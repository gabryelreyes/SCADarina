"""Checks of the SCADarina server over HTTP.

Run through tests/run.sh, which starts the container these talk to.
"""
import json
import os
import subprocess
import unittest
import urllib.error
import urllib.request
import uuid

BASE_URL = os.environ.get('SCADARINA_URL', 'http://127.0.0.1:5344').rstrip('/')
CONTAINER = os.environ.get('SCADARINA_CONTAINER', 'scadarina-test')


def request(method, path, body=None, headers=None):
    """Returns (status, headers, body bytes); HTTP errors are returned, not raised."""
    req = urllib.request.Request(BASE_URL + path, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=300) as res:
            return res.status, res.headers, res.read()
    except urllib.error.HTTPError as err:
        return err.code, err.headers, err.read()


def post_json(path, obj):
    return request('POST', path, json.dumps(obj).encode(), {'Content-Type': 'application/json'})


def render(code, engine='stable', preview=True):
    return post_json('/render', {
        'code': code, 'engine': engine, 'preview': preview, 'client': uuid.uuid4().hex,
    })


def upload(path, filename, content, fields=None):
    """Posts a file as a browser form would."""
    boundary = uuid.uuid4().hex
    parts = []
    for name, value in (fields or {}).items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        'Content-Type: application/octet-stream\r\n\r\n'.encode() + content + b'\r\n'
    )
    parts.append(f'--{boundary}--\r\n'.encode())
    return request('POST', path, b''.join(parts), {'Content-Type': f'multipart/form-data; boundary={boundary}'})


def in_container(shell_command):
    """Runs a shell command inside the app's container and returns what it printed."""
    return subprocess.run(
        ['docker', 'exec', CONTAINER, 'sh', '-c', shell_command],
        check=True, capture_output=True, text=True,
    ).stdout


class PageTests(unittest.TestCase):
    def test_page_and_editor_bundle_are_served(self):
        status, _, body = request('GET', '/')
        self.assertEqual(status, 200)
        self.assertIn(b'id="editor"', body)
        status, _, body = request('GET', '/static/js/vendor/codemirror.bundle.js')
        self.assertEqual(status, 200)
        self.assertGreater(len(body), 100_000)

    def test_version(self):
        status, _, body = request('GET', '/api/version')
        self.assertEqual((status, json.loads(body)), (200, {'version': '1.2'}))


class RenderTests(unittest.TestCase):
    def test_small_model_renders_on_both_engines(self):
        for engine in ('stable', 'nightly'):
            status, _, body = render('cube(5);\n', engine)
            self.assertEqual(status, 200, engine)
            self.assertGreater(len(body), 80, engine)

    def test_broken_model_reports_its_line(self):
        status, _, body = render('cube(10);\ntranslate([1,2,3]) {\n  sphere(r=5\n}\n')
        self.assertEqual(status, 500)
        self.assertEqual(
            json.loads(body)['diagnostics'][0],
            {'line': 4, 'severity': 'error', 'message': 'Parser error: syntax error'},
        )

    def test_warnings_arrive_with_a_successful_render(self):
        status, headers, _ = render('x = undefinedfn(3);\ncube(y);\ncube(5);\n')
        self.assertEqual(status, 200)
        diagnostics = json.loads(headers['X-Scad-Diagnostics'])
        self.assertEqual([d['line'] for d in diagnostics], [1, 2])


    def test_library_problem_is_reported_with_its_file(self):
        status, headers, _ = render('use <brokenlib/broken.scad>\nbroken_part();\ncube(1);\n')
        self.assertEqual(status, 200)
        items = [d for d in json.loads(headers['X-Scad-Diagnostics']) if 'file' in d]
        self.assertEqual(
            [(d['file'], d['fileLine'], d['severity'], 'line' in d) for d in items],
            [('brokenlib/broken.scad', 3, 'warning', False)],
        )
        self.assertIn('undefined_size', items[0]['message'])


class SaveTests(unittest.TestCase):
    def test_save_create_then_flags(self):
        name = f'save-{uuid.uuid4().hex[:8]}'
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'a', 'must_exist': True})[0], 404)
        status, _, body = post_json('/api/models', {'filename': name, 'code': 'a'})
        self.assertEqual((status, json.loads(body)['path']), (200, f'{name}.scad'))
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'b', 'overwrite': False})[0], 409)
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'c', 'must_exist': True})[0], 200)

    def test_save_into_subfolder(self):
        status, _, body = post_json('/api/models', {'filename': 'sub/deep', 'code': 'x'})
        self.assertEqual((status, json.loads(body)['path']), (200, 'sub/deep.scad'))

    def test_parent_path_is_refused(self):
        status, _, body = post_json('/api/models', {'filename': '../escape.scad', 'code': 'x'})
        self.assertNotEqual(status, 200)
        self.assertEqual(json.loads(body)['error'], 'Invalid path')


class PathTests(unittest.TestCase):
    def setUp(self):
        # A folder next to the models folder whose name starts the same way.
        in_container('mkdir -p /app/models_evil')

    def exists(self, path):
        return in_container(f'test -e {path} && echo yes || echo no').strip() == 'yes'

    def test_sibling_folder_is_refused(self):
        status, _, body = post_json('/api/models', {'filename': '../models_evil/x.scad', 'code': 'x'})
        self.assertNotEqual(status, 200)
        self.assertEqual(json.loads(body)['error'], 'Invalid path')
        self.assertFalse(self.exists('/app/models_evil/x.scad'))

    def test_backslash_escape_is_refused(self):
        status, _, _ = post_json('/api/models', {'filename': '..\\x.scad', 'code': 'x'})
        self.assertNotEqual(status, 200)
        self.assertFalse(self.exists('/app/x.scad'))

    def test_the_models_folder_itself_cannot_be_deleted_or_renamed(self):
        post_json('/api/models', {'filename': 'keep-me', 'code': 'cube(1);'})
        for path in ('.', './', 'sub/..'):
            self.assertEqual(request('DELETE', f'/api/models/item?path={path}')[0], 400, path)
            status, _, _ = post_json('/api/models/rename', {'oldPath': path, 'newName': 'gone'})
            self.assertEqual(status, 400, path)
        self.assertTrue(self.exists('/app/models/keep-me.scad'))

    def test_listing_a_sibling_folder_is_refused(self):
        self.assertNotEqual(request('GET', '/api/models?path=../models_evil')[0], 200)


class LibraryTests(unittest.TestCase):
    """The libraries folder can be looked at, never changed."""

    def listing(self, path=''):
        status, _, body = request('GET', f'/api/libraries?path={path}')
        self.assertEqual(status, 200, body)
        return json.loads(body)

    def test_folders_and_scad_files_are_listed(self):
        top = self.listing()
        self.assertEqual((top['folders'], top['files']), (['brokenlib', 'goodlib'], []))
        good = self.listing('goodlib')
        self.assertEqual((good['current'], good['folders'], good['files']), ('goodlib', ['parts'], ['shapes.scad']))
        self.assertEqual(self.listing('goodlib/parts')['files'], ['peg.scad'])

    def test_a_library_file_can_be_read(self):
        status, _, body = request('GET', '/api/libraries/file?path=goodlib/parts/peg.scad')
        self.assertEqual(status, 200, body)
        data = json.loads(body)
        self.assertEqual((data['filename'], data['path']), ('peg.scad', 'goodlib/parts/peg.scad'))
        self.assertIn('module peg(d = 5, h = 10)', data['content'])

    def test_only_scad_files_can_be_read(self):
        self.assertEqual(request('GET', '/api/libraries/file?path=goodlib/notes.txt')[0], 404)
        self.assertEqual(request('GET', '/api/libraries/file?path=goodlib')[0], 404)
        self.assertEqual(request('GET', '/api/libraries/file?path=goodlib/missing.scad')[0], 404)
        self.assertEqual(request('GET', '/api/libraries?path=missing')[0], 404)

    def test_paths_outside_the_libraries_folder_are_refused(self):
        for path in ('..', '../models', 'goodlib/../..', '..%5C..%5Cetc'):
            self.assertEqual(request('GET', f'/api/libraries?path={path}')[0], 400, path)
        # A leading slash is read as relative to the libraries folder, where there is no "etc".
        self.assertEqual(request('GET', '/api/libraries?path=%2Fetc')[0], 404)
        self.assertEqual(request('GET', '/api/libraries/file?path=%2Fetc%2Fpasswd')[0], 404)
        for path in ('../models/rooted.scad', '../../../../etc/passwd', 'goodlib/../../../../../app/app.py'):
            status, _, body = request('GET', f'/api/libraries/file?path={path}')
            self.assertEqual(status, 400, path)
            self.assertNotIn(b'root:', body)

    def test_links_out_of_the_folder_and_hidden_entries_are_not_shown(self):
        top = self.listing()
        self.assertNotIn('outside-folder', top['folders'])
        self.assertNotIn('outside-link.scad', top['files'])
        self.assertNotIn('.hidden', top['folders'])
        status, _, body = request('GET', '/api/libraries/file?path=outside-link.scad')
        self.assertEqual(status, 400)
        self.assertNotIn(b'root:', body)
        self.assertEqual(request('GET', '/api/libraries?path=outside-folder')[0], 400)
        self.assertEqual(request('GET', '/api/libraries/file?path=.hidden/secret.scad')[0], 404)

    def test_libraries_cannot_be_changed_through_the_app(self):
        for method in ('POST', 'PUT', 'DELETE'):
            self.assertEqual(request(method, '/api/libraries?path=goodlib', b'')[0], 405, method)
            self.assertEqual(request(method, '/api/libraries/file?path=goodlib/shapes.scad', b'')[0], 405, method)
        self.assertEqual(self.listing('goodlib')['files'], ['shapes.scad'])


class FormatTests(unittest.TestCase):
    """Format code: the server runs scadformat over the code it is sent."""

    def format(self, code):
        status, _, body = post_json('/api/format', {'code': code})
        return status, json.loads(body)

    def test_code_is_formatted(self):
        status, data = self.format('module box(w,h=5){\ndifference(){\ncube([w,w,h],center=true);\n      cylinder(d=w/2,h=h);\n}\n}\n')
        self.assertEqual(status, 200, data)
        self.assertEqual(data['code'], (
            'module box(w, h = 5) {\n'
            '  difference() {\n'
            '    cube([w, w, h], center = true);\n'
            '    cylinder(d = w / 2, h = h);\n'
            '  }\n'
            '}\n'
        ))

    def test_parameter_comments_stay_on_their_line(self):
        code = '/* [Size] */\n// outer width\nwidth=40;        // [10:5:100]\nlabel="a;b // c";// [text]\n'
        status, data = self.format(code)
        self.assertEqual(status, 200, data)
        self.assertEqual(data['code'], '/* [Size] */\n// outer width\nwidth = 40; // [10:5:100]\nlabel = "a;b // c"; // [text]\n')

    def test_formatted_code_is_left_as_it_is(self):
        once = self.format('for(i=[0:3])translate([i,0,0])cube(1);')[1]['code']
        self.assertEqual(self.format(once), (200, {'code': once}))

    def test_code_with_a_syntax_error_is_refused_with_its_line(self):
        status, data = self.format('cube(1);\nsphere(2;\n')
        self.assertEqual(status, 422, data)
        self.assertEqual(data['line'], 2)
        self.assertIn("missing ')'", data['error'])
        self.assertNotIn('code', data)

    def test_a_request_without_code_is_refused(self):
        self.assertEqual(post_json('/api/format', {})[0], 400)
        self.assertEqual(post_json('/api/format', {'code': 5})[0], 400)
        self.assertEqual(request('GET', '/api/format')[0], 405)

    def test_empty_code_stays_empty(self):
        self.assertEqual(self.format(''), (200, {'code': ''}))


class CleanupTests(unittest.TestCase):
    def test_no_render_file_is_left_behind(self):
        for code in ('cube(5);\n', 'cube(\n'):
            render(code)
        self.assertEqual(in_container('ls /tmp/scad_work | wc -l').strip(), '0')

    def test_the_whole_stl_still_arrives(self):
        status, headers, body = render('sphere(20, $fn=64);\n', 'stable', preview=False)
        self.assertEqual(status, 200)
        self.assertEqual(int(headers['Content-Length']), len(body))
        self.assertTrue(body.startswith(b'solid'))
        self.assertTrue(body.rstrip().endswith(b'endsolid OpenSCAD_Model'))


class OwnershipTests(unittest.TestCase):
    """The app runs as root; what it writes must belong to whoever owns the models folder."""

    def setUp(self):
        self.root = os.environ.get('SCADARINA_MODELS_DIR')
        if not self.root:
            self.skipTest('SCADARINA_MODELS_DIR is not set (tests/run.sh sets it)')
        self.owner = os.stat(self.root).st_uid

    def owner_of(self, rel):
        return os.lstat(os.path.join(self.root, rel)).st_uid

    def test_saved_file_and_new_folders_belong_to_the_folder_owner(self):
        self.assertEqual(post_json('/api/models', {'filename': 'own/deeper/file', 'code': 'x'})[0], 200)
        for rel in ('own', 'own/deeper', 'own/deeper/file.scad'):
            self.assertEqual(self.owner_of(rel), self.owner, rel)

    def test_new_folder_and_stl_copy_belong_to_the_folder_owner(self):
        self.assertEqual(post_json('/api/models/folder', {'path': '', 'name': 'made'})[0], 200)
        self.assertEqual(upload('/api/models/export', 'copy.stl', b'solid x\nendsolid x\n')[0], 200)
        self.assertEqual(upload('/api/models/upload', 'up.scad', b'cube(1);', {'path': 'uploads/new'})[0], 200)
        for rel in ('made', '_export', '_export/copy.stl', 'uploads', 'uploads/new', 'uploads/new/up.scad'):
            self.assertEqual(self.owner_of(rel), self.owner, rel)

    def test_root_owned_entries_are_adopted_at_start_up(self):
        self.assertEqual(self.owner_of('rooted.scad'), self.owner)

    def test_symlink_target_outside_the_folder_keeps_its_owner(self):
        self.assertEqual(in_container('stat -c %u /etc/passwd').strip(), '0')


if __name__ == '__main__':
    unittest.main()
