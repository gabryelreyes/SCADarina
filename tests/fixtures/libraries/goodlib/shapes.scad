// A small library used by the checks.
include <parts/peg.scad>

module rounded_plate(size = [40, 30, 3], radius = 4) {
  hull() {
    for (x = [radius, size.x - radius], y = [radius, size.y - radius])
      translate([x, y, 0]) cylinder(r = radius, h = size.z);
  }
}
