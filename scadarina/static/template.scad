// =====================================================================
//  Parametric box with lid - template for new SCADarina models
// =====================================================================
//  The file has four parts, always in this order:
//
//    1. PARAMETERS  values shown in the parameter panel, in groups
//    2. HIDDEN      constants and derived values, not shown
//    3. MODULES     building blocks: definitions only, they draw nothing
//    4. INSTANCES   the parts that are actually rendered
//
//  Everything is defined before it is used: parameters before the values
//  derived from them, helper modules before the modules that call them,
//  and all modules before the instances at the end of the file.
//
//  Rules for part 1:
//    - one parameter per line, written as  name = value;
//    - the comment line directly above a parameter is its label
//    - a comment after the semicolon picks the control:
//        [min:max] or [min:step:max]   slider
//        [a, b, c]                     dropdown
//        [value:Label, value:Label]    dropdown with labels
//        a number (vectors only)       step of the arrow buttons
//    - the decimals of a number set its step: 2.0 steps by 0.1
//    - a block comment holding a name in square brackets starts a group
// =====================================================================


// ---------------------------------------------------------------------
//  1. PARAMETERS
// ---------------------------------------------------------------------

/* [Part] */
// which part to render
part = "assembly"; // [assembly:Assembly (closed), exploded:Exploded view, body:Body only, lid:Lid only (print side down), plate:Print plate (body + lid)]

/* [Dimensions] */
// inner size: width, depth, height (mm)
inner_size = [60, 40, 25]; // 1
// wall and floor thickness (mm)
wall = 2.0;
// inner corner radius (mm)
corner_radius = 4; // [1:0.5:15]

/* [Lid] */
// add a lid
with_lid = true;
// lid thickness (mm)
lid_thickness = 2.0;
// depth of the lip that holds the lid (mm)
lip_depth = 3; // [1:0.5:8]
// gap between lip and box wall (mm)
clearance = 0.20;

/* [Label] */
// engrave a text into the lid
with_label = true;
// label text
label = "SCADarina";
// text height (mm)
label_size = 7; // [3:1:20]
// engraving depth (mm)
label_depth = 0.6;

/* [Appearance] */
// model colour in the viewer
body_color = "#f09c2a";
// curve quality of the full render
quality = 48; // [24:Draft, 48:Normal, 96:Fine]


// ---------------------------------------------------------------------
//  2. HIDDEN - nothing below this marker appears in the parameter panel
// ---------------------------------------------------------------------

/* [Hidden] */

// Special variables cannot be parameters themselves, so they are set here.
$fn = quality;

// Constants
eps = 0.01;          // small overlap that keeps boolean operations clean
lip_wall = 1.6;      // thickness of the lid lip
explode_gap = 15;    // lid distance in the exploded view
plate_gap = 10;      // distance between parts on the print plate

// Derived values: computed from the parameters, never edited by hand
outer_size = [
    inner_size.x + 2 * wall,
    inner_size.y + 2 * wall,
    inner_size.z + wall
];
outer_radius = corner_radius + wall;
lip_size = [inner_size.x - 2 * clearance, inner_size.y - 2 * clearance];
lip_radius = corner_radius - clearance;


// ---------------------------------------------------------------------
//  3. MODULES - definitions only. Each module is defined before it is
//     used: helpers first, then features, then the parts built from them.
// ---------------------------------------------------------------------

// --- Helpers ---------------------------------------------------------

// 2D rectangle with rounded corners, centred on the origin.
// The radius is limited so it can never exceed half the shorter side.
module rounded_rect(size, radius) {
    r = max(eps, min(radius, min(size.x, size.y) / 2 - eps));
    hull() {
        for (sx = [-1, 1], sy = [-1, 1]) {
            translate([sx * (size.x / 2 - r), sy * (size.y / 2 - r)]) circle(r = r);
        }
    }
}

// Solid block with rounded vertical edges, centred in x and y.
module rounded_block(size, radius) {
    linear_extrude(height = size.z) rounded_rect([size.x, size.y], radius);
}

// --- Features --------------------------------------------------------

// Ring that slides into the box opening.
module lid_lip() {
    linear_extrude(height = lip_depth + eps) {
        difference() {
            rounded_rect(lip_size, lip_radius);
            offset(delta = -lip_wall) rounded_rect(lip_size, lip_radius);
        }
    }
}

// Label volume that is cut out of the lid.
module label_text() {
    linear_extrude(height = label_depth + eps) {
        text(label, size = label_size, halign = "center", valign = "center");
    }
}

// --- Parts -----------------------------------------------------------

// Open box, centred on the origin, standing on z = 0.
module body() {
    difference() {
        rounded_block(outer_size, outer_radius);
        translate([0, 0, wall])
            rounded_block([inner_size.x, inner_size.y, inner_size.z + eps], corner_radius);
    }
}

// Lid as it sits on the box: plate from z = 0 upwards, lip pointing down.
module lid() {
    difference() {
        union() {
            rounded_block([outer_size.x, outer_size.y, lid_thickness], outer_radius);
            translate([0, 0, -lip_depth]) lid_lip();
        }
        if (with_label) translate([0, 0, lid_thickness - label_depth]) label_text();
    }
}

// Lid turned over so the flat side lies on the print bed.
module lid_for_printing() {
    translate([0, 0, lid_thickness]) rotate([180, 0, 0]) lid();
}


// ---------------------------------------------------------------------
//  4. INSTANCES - what gets rendered. Only calls to modules live here,
//     after everything they use has been defined.
// ---------------------------------------------------------------------

color(body_color) {
    if (part == "assembly") {
        body();
        if (with_lid) translate([0, 0, outer_size.z]) lid();
    } else if (part == "exploded") {
        body();
        if (with_lid) translate([0, 0, outer_size.z + explode_gap]) lid();
    } else if (part == "body") {
        body();
    } else if (part == "lid") {
        lid_for_printing();
    } else if (part == "plate") {
        body();
        if (with_lid) translate([outer_size.x + plate_gap, 0, 0]) lid_for_printing();
    }
}
