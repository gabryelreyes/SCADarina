import os
import re
import shutil
import signal
import subprocess
import threading
import time
import uuid
import json
from collections import OrderedDict
from flask import Flask, request, jsonify, send_file, render_template, send_from_directory

APP_VERSION = "1.2"

app = Flask(__name__)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
MODELS_DIR = os.path.join(BASE_DIR, "models")
UPLOAD_DIR = "/tmp/scad_work"
# Where OpenSCAD looks for libraries; the app only ever reads this folder.
LIBRARIES_DIR = os.path.expanduser("~/.local/share/OpenSCAD/libraries")
LIBRARY_FILE_LIMIT = 5 * 1024 * 1024
# scadformat formats code for "Format code"; None when the image was built without it.
FORMATTER = shutil.which('scadformat')
FORMAT_TIMEOUT = 15
FORMAT_CODE_LIMIT = 2 * 1024 * 1024

os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(UPLOAD_DIR, exist_ok=True)


def remove_quietly(path):
    try:
        os.remove(path)
    except OSError:
        pass


def models_owner():
    """The (uid, gid) that entries in the models folder should have, or None to leave them alone.

    The app runs as root inside the container, so everything it creates would belong to
    root and the user could not edit or delete it from outside. Only when the models
    folder itself belongs to somebody else is there an owner to hand things to.
    """
    try:
        if os.geteuid() != 0:
            return None
        info = os.stat(MODELS_DIR)
    except (AttributeError, OSError):
        return None
    if info.st_uid == 0:
        return None
    return info.st_uid, info.st_gid


def give_to(path, owner):
    """Hands one root-owned entry to `owner`. Links are never followed; failures are ignored."""
    try:
        if os.lstat(path).st_uid == 0:
            os.chown(path, owner[0], owner[1], follow_symlinks=False)
    except OSError:
        pass


def adopt_owner(path):
    """Gives something the app just created the owner of the models folder,
    together with the folders that were created above it on the way."""
    owner = models_owner()
    if not owner:
        return
    root = os.path.abspath(MODELS_DIR)
    path = os.path.abspath(path)
    while path != root and path.startswith(root + os.sep):
        give_to(path, owner)
        path = os.path.dirname(path)


def adopt_existing():
    """Start-up pass: entries left behind as root by earlier versions get the same owner."""
    owner = models_owner()
    if not owner:
        return
    for folder, dirnames, filenames in os.walk(MODELS_DIR, followlinks=False):
        for name in dirnames + filenames:
            give_to(os.path.join(folder, name), owner)


adopt_existing()

# Render files of a previous run that was stopped half-way are of no use any more.
for leftover in os.listdir(UPLOAD_DIR):
    remove_quietly(os.path.join(UPLOAD_DIR, leftover))

@app.route('/')
def index():
    return send_from_directory(STATIC_DIR, 'index.html')

@app.route('/api/format', methods=['POST'])
def format_code():
    """Returns the code it is sent with tidy spacing and indentation. Nothing is stored."""
    data = request.get_json(silent=True)
    code = data.get('code') if isinstance(data, dict) else None
    if not isinstance(code, str):
        return jsonify({'error': 'Code required'}), 400
    if len(code.encode('utf-8')) > FORMAT_CODE_LIMIT:
        return jsonify({'error': 'The code is too long to format'}), 413
    if not FORMATTER:
        return jsonify({'error': 'this image was built without the formatter (scadformat)'}), 501
    if not code.strip():
        return jsonify({'code': code})

    try:
        result = subprocess.run(
            [FORMATTER, '--log-level', 'error'],
            input=code.encode('utf-8'), capture_output=True, timeout=FORMAT_TIMEOUT, cwd='/tmp',
        )
    except subprocess.TimeoutExpired:
        return jsonify({'error': 'the formatter took too long'}), 504
    except OSError as e:
        return jsonify({'error': f'the formatter could not be started: {e}'}), 500

    problems = result.stderr.decode('utf-8', errors='replace')
    if result.returncode != 0:
        syntax = re.search(r'syntax error on line (\d+):(\d+) - ([^\n]*)', problems)
        if syntax:
            line, column, message = int(syntax.group(1)), int(syntax.group(2)), syntax.group(3).strip()
            return jsonify({
                'error': f'syntax error on line {line}: {message}', 'line': line, 'column': column,
            }), 422
        last = problems.strip().splitlines()[-1:] or ['the formatter failed']
        return jsonify({'error': last[0][:300]}), 500

    formatted = result.stdout.decode('utf-8', errors='replace')
    # The formatter may only change spacing. Anything else would change the model.
    if ''.join(formatted.split()) != ''.join(code.split()):
        return jsonify({'error': 'the formatter changed more than spacing, so the code was left as it is'}), 500
    return jsonify({'code': formatted})

@app.route('/api/version')
def version():
    return jsonify({'version': APP_VERSION})

@app.route('/favicon.ico')
def favicon():
    return send_from_directory(
        STATIC_DIR,
        'favicon.ico',
        mimetype='image/x-icon',
        max_age=0
    )

@app.route('/svg/<path:filename>')
def serve_svg(filename):
    return send_from_directory(
        os.path.join(STATIC_DIR, 'svg'),
        filename,
        mimetype='image/svg+xml'
    )

def get_safe_path(rel_path):
    """Returns the absolute path for a path inside the models folder, or raises ValueError."""
    rel_path = rel_path.strip().replace('\\', '/').lstrip('/')
    root = os.path.abspath(MODELS_DIR)
    full_path = os.path.abspath(os.path.join(root, rel_path))
    # The folder itself or something below it. A plain prefix check would also
    # accept a sibling such as /app/models_backup.
    if full_path != root and not full_path.startswith(root + os.sep):
        raise ValueError("Invalid path")
    return full_path

def is_models_root(path):
    """True for the models folder itself, which get_safe_path lets through for listing."""
    return os.path.abspath(path) == os.path.abspath(MODELS_DIR)

@app.route('/api/models', methods=['GET'])
def list_models():
    folder = request.args.get('path', '').strip()
    try:
        target_dir = get_safe_path(folder)
        if not os.path.exists(target_dir):
            return jsonify({'current': folder, 'folders': [], 'files': []})
        
        folders = []
        files = []
        for entry in os.scandir(target_dir):
            if entry.name.startswith('.'):
                continue
            if entry.is_dir():
                folders.append(entry.name)
            elif entry.is_file() and entry.name.lower().endswith(('.scad', '.csg', '.stl', '.obj', '.3mf')):
                files.append(entry.name)
        
        folders.sort(key=str.lower)
        files.sort(key=str.lower)
        return jsonify({'current': folder.replace('\\', '/'), 'folders': folders, 'files': files})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

def get_library_path(rel_path):
    """Returns the absolute path for a path inside the libraries folder, or raises ValueError.

    Links are resolved first: one that points out of the folder is refused.
    """
    rel_path = rel_path.strip().replace('\\', '/').lstrip('/')
    root = os.path.realpath(LIBRARIES_DIR)
    full_path = os.path.realpath(os.path.join(root, rel_path))
    if full_path != root and not full_path.startswith(root + os.sep):
        raise ValueError("Invalid path")
    return full_path

def is_shown_library_path(rel_path):
    """Hidden files and folders (such as .git) are neither listed nor served."""
    return not any(part.startswith('.') for part in rel_path.replace('\\', '/').split('/'))

@app.route('/api/libraries', methods=['GET'])
def list_libraries():
    folder = request.args.get('path', '').strip().replace('\\', '/').strip('/')
    try:
        target_dir = get_library_path(folder)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    try:
        if not os.path.isdir(target_dir) or not is_shown_library_path(folder):
            if folder:
                return jsonify({'error': 'Folder not found'}), 404
            return jsonify({'current': '', 'folders': [], 'files': []})

        folders = []
        files = []
        for entry in os.scandir(target_dir):
            if entry.name.startswith('.'):
                continue
            try:
                get_library_path(os.path.join(folder, entry.name))
            except ValueError:
                continue  # a link that leaves the libraries folder
            if entry.is_dir():
                folders.append(entry.name)
            elif entry.is_file() and entry.name.lower().endswith('.scad'):
                files.append(entry.name)

        folders.sort(key=str.lower)
        files.sort(key=str.lower)
        return jsonify({'current': folder, 'folders': folders, 'files': files})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/libraries/file', methods=['GET'])
def load_library_file():
    filepath = request.args.get('path', '').strip().replace('\\', '/').strip('/')
    try:
        path = get_library_path(filepath)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    try:
        if not os.path.isfile(path) or not path.lower().endswith('.scad') or not is_shown_library_path(filepath):
            return jsonify({'error': 'File not found'}), 404
        if os.path.getsize(path) > LIBRARY_FILE_LIMIT:
            return jsonify({'error': 'File is too large to show'}), 413
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            return jsonify({'filename': os.path.basename(filepath), 'path': filepath, 'content': f.read()})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models', methods=['POST'])
def save_model_file():
    data = request.get_json(silent=True) or {}
    filename = str(data.get('filename') or '').strip().replace('\\', '/')
    code = data.get('code')
    if not filename or filename.endswith('/'):
        return jsonify({'error': 'No filename provided'}), 400
    if not isinstance(code, str):
        return jsonify({'error': 'No code provided'}), 400
    if not filename.lower().endswith(('.scad', '.csg')):
        filename += '.scad'
    # "save as" sends overwrite=false to be asked first; "save" of an open file sends
    # must_exist=true so a file renamed or deleted meanwhile is not silently recreated.
    overwrite = data.get('overwrite', True) is not False
    must_exist = data.get('must_exist', False) is True

    try:
        dest_path = get_safe_path(filename)
        if os.path.isdir(dest_path):
            return jsonify({'error': 'A folder with that name already exists'}), 400
        rel_path = os.path.relpath(dest_path, MODELS_DIR).replace(os.sep, '/')
        exists = os.path.isfile(dest_path)
        if must_exist and not exists:
            return jsonify({'error': f'{rel_path} no longer exists', 'path': rel_path}), 404
        if exists and not overwrite:
            return jsonify({'error': f'{rel_path} already exists', 'path': rel_path}), 409
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        with open(dest_path, 'w', encoding='utf-8') as f:
            f.write(code)
        adopt_owner(dest_path)
        return jsonify({'success': True, 'filename': os.path.basename(dest_path), 'path': rel_path})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/file', methods=['GET'])
def load_model_file():
    filepath = request.args.get('path', '').strip()
    try:
        path = get_safe_path(filepath)
        if not os.path.exists(path) or os.path.isdir(path):
            return jsonify({'error': 'File not found'}), 404
        
        lower = path.lower()
        if lower.endswith('.stl'):
            return send_file(path, mimetype='application/sla', as_attachment=False)
        elif lower.endswith('.obj'):
            return send_file(path, mimetype='text/plain', as_attachment=False)
        elif lower.endswith('.3mf'):
            return send_file(path, mimetype='application/vnd.ms-package.3dmanufacturing-3dmodel+xml', as_attachment=False)
        
        with open(path, 'r', encoding='utf-8') as f:
            return jsonify({'filename': os.path.basename(path), 'path': filepath, 'content': f.read()})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/download', methods=['GET'])
def download_model_file():
    filepath = request.args.get('path', '').strip()
    try:
        path = get_safe_path(filepath)
        if not os.path.exists(path) or os.path.isdir(path):
            return jsonify({'error': 'File not found'}), 404
        return send_file(path, as_attachment=True, download_name=os.path.basename(path))
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/upload', methods=['POST'])
def upload_to_folder():
    if 'file' not in request.files:
        return jsonify({'error': 'No file uploaded'}), 400
    file = request.files['file']
    folder = request.form.get('path', '').strip()
    filename = request.form.get('filename', file.filename).strip()
    if not filename:
        return jsonify({'error': 'No filename provided'}), 400

    try:
        target_dir = get_safe_path(folder)
        os.makedirs(target_dir, exist_ok=True)
        dest_path = os.path.join(target_dir, os.path.basename(filename))
        file.save(dest_path)
        adopt_owner(dest_path)
        return jsonify({'success': True, 'filename': os.path.basename(filename)})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/folder', methods=['POST'])
def create_model_folder():
    data = request.get_json() or {}
    folder = data.get('path', '').strip()
    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Folder name required'}), 400
    try:
        parent_dir = get_safe_path(folder)
        new_dir = os.path.join(parent_dir, os.path.basename(name))
        os.makedirs(new_dir, exist_ok=True)
        adopt_owner(new_dir)
        return jsonify({'success': True, 'name': os.path.basename(name)})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/rename', methods=['POST'])
def rename_model_item():
    data = request.get_json() or {}
    old_rel = data.get('oldPath', '').strip()
    new_name = data.get('newName', '').strip()
    if not old_rel or not new_name:
        return jsonify({'error': 'Path and new name required'}), 400
    try:
        old_path = get_safe_path(old_rel)
        if is_models_root(old_path):
            return jsonify({'error': 'The models folder itself cannot be renamed'}), 400
        if not os.path.exists(old_path):
            return jsonify({'error': 'Item not found'}), 404
        parent_dir = os.path.dirname(old_path)
        new_path = os.path.join(parent_dir, os.path.basename(new_name))
        os.rename(old_path, new_path)
        return jsonify({'success': True, 'newName': os.path.basename(new_name)})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/item', methods=['DELETE'])
def delete_model_item():
    rel_path = request.args.get('path', '').strip()
    if not rel_path:
        return jsonify({'error': 'Path required'}), 400
    try:
        target_path = get_safe_path(rel_path)
        if is_models_root(target_path):
            return jsonify({'error': 'The models folder itself cannot be deleted'}), 400
        if not os.path.exists(target_path):
            return jsonify({'error': 'Item not found'}), 404
        if os.path.isdir(target_path):
            import shutil
            shutil.rmtree(target_path)
        else:
            os.remove(target_path)
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/models/export', methods=['POST'])
def save_exported_stl():
    if 'file' not in request.files:
        return jsonify({'error': 'No file uploaded'}), 400
    file = request.files['file']
    filename = request.form.get('filename', file.filename).strip()
    if not filename:
        return jsonify({'error': 'No filename provided'}), 400
    if not filename.lower().endswith('.stl'):
        filename += '.stl'

    export_dir = os.path.join(MODELS_DIR, '_export')
    os.makedirs(export_dir, exist_ok=True)
    safe_name = os.path.basename(filename)
    dest_path = os.path.join(export_dir, safe_name)

    try:
        file.save(dest_path)
        adopt_owner(dest_path)
        return jsonify({'success': True, 'filename': safe_name})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

DIAGNOSTIC_RE = re.compile(r'^(ERROR|WARNING|DEPRECATED):\s*(.*?)(?:,?\s+in file (.*?), line (\d+))?\s*$')

def library_file_name(file_ref):
    """Names a file other than the model for the user: its path below the libraries folder."""
    path = file_ref.replace('\\', '/')
    if 'libraries/' in path:
        return path.rsplit('libraries/', 1)[1]
    return os.path.basename(path)

def parse_diagnostics(output, scad_name, limit=15):
    """Extract the OpenSCAD messages that name a line.

    A message about the submitted code carries 'line'. A message about another
    file (an included library) carries 'file' and 'fileLine' instead: its line
    number does not refer to the code in the editor.
    """
    diagnostics = []
    for raw in output.splitlines():
        match = DIAGNOSTIC_RE.match(raw.strip())
        if not match:
            continue
        level, message, file_ref, line_no = match.groups()
        if not line_no:
            continue
        item = {
            'severity': 'error' if level == 'ERROR' else 'warning',
            'message': (message or level)[:200],
        }
        if os.path.basename(file_ref or '') in ('', scad_name):
            item['line'] = int(line_no)
        else:
            item['file'] = library_file_name(file_ref)[:200]
            item['fileLine'] = int(line_no)
        diagnostics.append(item)
        if len(diagnostics) >= limit:
            break
    return diagnostics

# Engine output of the latest renders, kept in memory so the UI can fetch it by id.
# The render response body is the STL itself and a log is too long for a header.
RENDER_LOG_KEEP = 32
RENDER_LOG_MAX_CHARS = 200_000
render_logs = OrderedDict()
render_logs_lock = threading.Lock()

def clip_log(text, limit=RENDER_LOG_MAX_CHARS):
    """Shorten a very long log, keeping its start and (mostly) its end."""
    if len(text) <= limit:
        return text
    head = limit // 4
    tail = limit - head
    omitted = len(text) - limit
    return f"{text[:head]}\n... [{omitted} characters omitted] ...\n{text[-tail:]}"

def store_render_log(task_id, entry):
    with render_logs_lock:
        render_logs[task_id] = entry
        while len(render_logs) > RENDER_LOG_KEEP:
            render_logs.popitem(last=False)

@app.route('/render/log/<task_id>', methods=['GET'])
def render_log(task_id):
    with render_logs_lock:
        entry = render_logs.get(task_id)
    if entry is None:
        return jsonify({'error': 'Log not found'}), 404
    return jsonify(entry)

# Seconds a single OpenSCAD run may take before it is killed; 0 or less disables the limit.
try:
    RENDER_TIMEOUT = float(os.environ.get("RENDER_TIMEOUT", "300"))
except ValueError:
    RENDER_TIMEOUT = 300.0

# The render each client (browser tab) has running. A tab only ever wants its latest
# request, so a new render, or an explicit cancel, kills the one before it.
active_renders = {}
active_renders_lock = threading.Lock()

def kill_render(proc):
    """Kill OpenSCAD and anything it started: it runs in a process group of its own.

    A child that outlives it (the engine may be a wrapper script or an AppImage) would
    keep running and hold the output pipes open, so the request would not return.
    """
    if proc.returncode is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass

def supersede_render(client_id, replacement=None):
    """Kill the client's running render and register `replacement` in its place."""
    if not client_id:
        return
    with active_renders_lock:
        previous = active_renders.pop(client_id, None)
        if replacement is not None:
            active_renders[client_id] = replacement
        if previous is not None:
            previous['superseded'] = True
            kill_render(previous['proc'])

@app.route('/render/cancel', methods=['POST'])
def cancel_render():
    supersede_render(request.args.get('client', '').strip()[:64])
    return '', 204

@app.route('/render', methods=['POST'])
def render_scad():
    data = request.get_json() or {}
    code = data.get('code', '')
    params = data.get('params', {})
    is_preview = data.get('preview', False)
    client_id = str(data.get('client') or '').strip()[:64]

    if not code:
        return jsonify({'error': 'No code provided'}), 400

    task_id = str(uuid.uuid4())
    scad_path = os.path.join(UPLOAD_DIR, f"{task_id}.scad")
    stl_path = os.path.join(UPLOAD_DIR, f"{task_id}.stl")

    with open(scad_path, "w", encoding="utf-8") as f:
        f.write(code)

    version_mode = data.get('engine', '').strip().lower() or os.environ.get("OPENSCAD_VERSION", "stable").strip().lower()
    if version_mode == "nightly" and os.path.exists("/usr/bin/openscad-nightly"):
        cmd = ["openscad-nightly", "--enable=manifold", scad_path, "-o", stl_path]
    elif version_mode == "nightly" and os.path.exists("/usr/local/bin/openscad-nightly"):
        cmd = ["/usr/local/bin/openscad-nightly", "--enable=manifold", scad_path, "-o", stl_path]
    else:
        cmd = ["openscad", scad_path, "-o", stl_path]

    if is_preview:
        cmd.extend([
            "-D", "$fs=4.0",
            "-D", "$fa=20.0",
            "-D", "$fn=12"
        ])

    started = time.monotonic()
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            start_new_session=True)
    render = {'proc': proc, 'superseded': False}
    supersede_render(client_id, render)

    timed_out = False
    try:
        stdout, stderr = proc.communicate(timeout=RENDER_TIMEOUT if RENDER_TIMEOUT > 0 else None)
    except subprocess.TimeoutExpired:
        timed_out = True
        kill_render(proc)
        stdout, stderr = proc.communicate()
    finally:
        with active_renders_lock:
            if active_renders.get(client_id) is render:
                del active_renders[client_id]
        remove_quietly(scad_path)
    seconds = time.monotonic() - started

    # A killed run can leave a partial STL behind.
    if timed_out or render['superseded']:
        remove_quietly(stl_path)

    if render['superseded']:
        # The client has already moved on to a newer render: no log is kept for this one.
        return jsonify({'error': 'Render cancelled', 'superseded': True}), 409

    stl_generated = os.path.exists(stl_path) and os.path.getsize(stl_path) > 0
    diagnostics = parse_diagnostics(stderr, os.path.basename(scad_path))

    # The temporary file names mean nothing to the user: show them as model.scad / model.stl.
    # OpenSCAD prints them bare, absolute or relative (../tmp/...), so the whole path goes.
    def readable(text):
        for path, name in ((scad_path, 'model.scad'), (stl_path, 'model.stl')):
            text = re.sub(r'[^\s\'"]*' + re.escape(os.path.basename(path)), name, text)
        return text

    timeout_msg = f'Render timed out after {RENDER_TIMEOUT:g} s and was stopped.'
    log_parts = [stdout, stderr]
    if timed_out:
        log_parts.append(f'ERROR: {timeout_msg}')
    output = '\n'.join(part.strip('\n') for part in log_parts if part.strip())
    store_render_log(task_id, {
        'command': readable(' '.join(cmd)),
        'engine': os.path.basename(cmd[0]),
        'preview': bool(is_preview),
        'exitCode': proc.returncode,
        'seconds': round(seconds, 2),
        'success': stl_generated,
        'log': clip_log(readable(output)),
    })

    if timed_out:
        response = jsonify({
            'error': f'{timeout_msg} Try the nightly engine or a simpler model, or raise RENDER_TIMEOUT.',
            'diagnostics': diagnostics,
            'timeout': True
        })
        response.headers['X-Scad-Log-Id'] = task_id
        return response, 504

    if not stl_generated:
        remove_quietly(stl_path)
        err_msg = stderr.strip() or stdout.strip() or 'OpenSCAD failed to generate STL'
        response = jsonify({'error': err_msg, 'diagnostics': diagnostics})
        response.headers['X-Scad-Log-Id'] = task_id
        return response, 500

    # The file is removed right away: the open handle keeps its content readable
    # until the response has been sent, and nothing is left behind afterwards.
    stl_file = open(stl_path, 'rb')
    stl_size = os.fstat(stl_file.fileno()).st_size
    remove_quietly(stl_path)
    response = send_file(stl_file, mimetype='application/sla', as_attachment=False)
    response.content_length = stl_size
    response.headers['X-Scad-Log-Id'] = task_id
    if diagnostics:
        # The body is the STL itself, so warnings travel in a header (JSON, ASCII-escaped).
        response.headers['X-Scad-Diagnostics'] = json.dumps(diagnostics)
    return response

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)
