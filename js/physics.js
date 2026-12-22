/**
 * Maqueen Studio 3D — True 6-DOF Quaternion Rigid-Body Physics Engine (240 Hz)
 * Calibrated to DFRobot Maqueen Lite V4.2 (ROB0148-EN) + BBC micro:bit V2 + 3xAAA + HC-SR04
 *
 * Architecture:
 * - Full 6-DOF Rigid Body per robot:
 *     CoM world position (px, py, pz), unit Quaternion (qx, qy, qz, qw),
 *     3D linear velocity (vx, vy, vz), 3D angular velocity (wx, wy, wz),
 *     and true 3D principal inertia tensor rotated into world space.
 * - Exact 3D Analytical World Geometry:
 *     Floor plane, 4 perimeter curb walls, oriented 3D boxes/walls/floating platforms (OBB),
 *     vertical cylinders & cones, and exact 2D-extruded 3D convex wedges/prisms/hollow-arch bridges.
 *     Zero heightmap teleporting: vertical edges > ~8 mm block wheels solidly!
 * - True Flat Wheel Cylinders + Multi-Point 3D Hull:
 *     Two flat 42mm x 9mm wheel cylinders via exact Wheel-Disk Rim Projection (zero scalloping),
 *     low-friction front ball caster, and chassis/battery/HC-SR04/micro:bit 3D hull spheres.
 *     Driving off a ledge loses support on overhanging wheels first -> natural 3D tipping & tumbling!
 * - Unified 240 Hz Projected Gauss-Seidel (Sequential Impulse) Contact Solver:
 *     Solves ALL world contacts, wheel drive traction, and 4-primitive robot-to-robot contacts
 *     simultaneously with strict Coulomb friction clamping and split-impulse position stabilization
 *     (zero bounce explosions, zero wild spinning, zero floor clipping).
 */
(function (global) {
  'use strict';

  const FIXED_DT = 1 / 240;
  const GRAVITY = 9.81;
  const PGS_ITERATIONS = 8;
  const POS_SLOP = 0.0004;
  const POS_PERCENT = 0.36;

  // Center of Mass in Maqueen 3D model local coordinates (meters):
  // Stable under normal driving & flat sumo pushing, yet pops real wheelies on reverse->forward slams!
  const COM_X = 0.0;
  const COM_Y = 0.022;
  const COM_Z = 0.009;

  // Exact wheel geometry (42mm diameter x ~9mm flat cylinder at x = ±37mm)
  const WHEEL_X = 0.037;
  const WHEEL_Y = 0.021;
  const WHEEL_Z = 0.000;
  const WHEEL_RADIUS = 0.021;
  const WHEEL_TUBE_R = 0.0045;
  const WHEEL_RING_R = WHEEL_RADIUS - WHEEL_TUBE_R; // 0.0165 m
  const WHEEL_HALF_W = 0.0045;

  // Hull spheres in model-local coordinates [x, y, z, radius, mu, kind]
  // Matched millimeter-for-millimeter to Maqueen3DModel in js/scene3d.js!
  const HULL_POINTS = [
    // Front POM ball caster (touches y = 0.000, ultra-low rolling friction)
    { lx: 0.000, ly: 0.0062, lz: 0.036, r: 0.0062, mu: 0.04, kind: 'caster' },
    // Front PCB lower bumper (y = 17mm, -8mm below CoM -> balances upper HC-SR04 so flat rams stay level!)
    { lx: +0.020, ly: 0.017, lz: 0.045, r: 0.005, mu: 0.55, kind: 'chassis' },
    { lx: -0.020, ly: 0.017, lz: 0.045, r: 0.005, mu: 0.55, kind: 'chassis' },
    // Front HC-SR04 upper bumper (y = 33mm, +8mm above CoM -> symmetric flat front wall!)
    { lx: +0.020, ly: 0.033, lz: 0.045, r: 0.005, mu: 0.55, kind: 'upper' },
    { lx: -0.020, ly: 0.033, lz: 0.045, r: 0.005, mu: 0.55, kind: 'upper' },
    // Rear PCB bumper corners (14mm ground clearance + realistic ~30deg anti-wheelie stop)
    { lx: +0.028, ly: 0.0185, lz: -0.027, r: 0.0045, mu: 0.25, kind: 'chassis' },
    { lx: -0.028, ly: 0.0185, lz: -0.027, r: 0.0045, mu: 0.25, kind: 'chassis' },
    // Rear 3xAAA battery pack upper corners
    { lx: +0.024, ly: 0.031, lz: -0.028, r: 0.005, mu: 0.60, kind: 'upper' },
    { lx: -0.024, ly: 0.031, lz: -0.028, r: 0.005, mu: 0.60, kind: 'upper' },
    // Mid chassis flanks (between wheels and nose)
    { lx: +0.028, ly: 0.020, lz: 0.014, r: 0.005, mu: 0.50, kind: 'chassis' },
    { lx: -0.028, ly: 0.020, lz: 0.014, r: 0.005, mu: 0.50, kind: 'chassis' },
    // Vertical BBC micro:bit V2 mid-height (prevents thin bridge/platform slabs from passing through!)
    { lx: +0.022, ly: 0.048, lz: 0.002, r: 0.006, mu: 0.68, kind: 'upper' },
    { lx: -0.022, ly: 0.048, lz: 0.002, r: 0.006, mu: 0.68, kind: 'upper' },
    // BBC micro:bit V2 vertical top corners (exact top at y = 0.070 m)
    { lx: +0.024, ly: 0.066, lz: 0.000, r: 0.004, mu: 0.78, kind: 'roof' },
    { lx: -0.024, ly: 0.066, lz: 0.000, r: 0.004, mu: 0.78, kind: 'roof' }
  ];

  // ===========================================================================
  // Quaternion & 3x3 Rotation Matrix Utilities (Zero Allocations in Hot Path)
  // ===========================================================================
  function quatToMat3(qx, qy, qz, qw, out) {
    const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
    const xx = qx * x2, xy = qx * y2, xz = qx * z2;
    const yy = qy * y2, yz = qy * z2, zz = qz * z2;
    const wx = qw * x2, wy = qw * y2, wz = qw * z2;
    // Row-major 3x3:
    // Column 0 (Local +X in world) = (m[0], m[3], m[6])
    // Column 1 (Local +Y in world) = (m[1], m[4], m[7])
    // Column 2 (Local +Z in world) = (m[2], m[5], m[8])
    out[0] = 1 - (yy + zz); out[1] = xy - wz;       out[2] = xz + wy;
    out[3] = xy + wz;       out[4] = 1 - (xx + zz); out[5] = yz - wx;
    out[6] = xz - wy;       out[7] = yz + wx;       out[8] = 1 - (xx + yy);
  }

  function computeWorldInvInertia(R, invIx, invIy, invIz, out) {
    // I_world^-1 = R * diag(invIx, invIy, invIz) * R^T
    const a00 = R[0] * invIx, a01 = R[1] * invIy, a02 = R[2] * invIz;
    const a10 = R[3] * invIx, a11 = R[4] * invIy, a12 = R[5] * invIz;
    const a20 = R[6] * invIx, a21 = R[7] * invIy, a22 = R[8] * invIz;

    out[0] = a00 * R[0] + a01 * R[1] + a02 * R[2];
    out[1] = a00 * R[3] + a01 * R[4] + a02 * R[5];
    out[2] = a00 * R[6] + a01 * R[7] + a02 * R[8];
    out[3] = out[1];
    out[4] = a10 * R[3] + a11 * R[4] + a12 * R[5];
    out[5] = a10 * R[6] + a11 * R[7] + a12 * R[8];
    out[6] = out[2];
    out[7] = out[5];
    out[8] = a20 * R[6] + a21 * R[7] + a22 * R[8];
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // ===========================================================================
  // Exact 3D Analytical Distance / Contact Queries (Zero Heightmap Hacks!)
  // ===========================================================================

  /**
   * Exact closest point & signed distance from 3D point (lx, ly, lz) in obstacle-local
   * coordinates to a 2D convex polygon in (z, y) extruded along x in [-hx, +hx].
   * Polygon vertices MUST be ordered counter-clockwise in (z, y).
   * Returns { qx, qy, qz, nx, ny, nz, dist, inside } in local obstacle frame.
   */
  function queryExtrudedPoly2D(lx, ly, lz, hx, polyZY) {
    const n = polyZY.length;
    let inside2D = true;
    let maxSignedEdge = -Infinity;
    let bestInNz = 0, bestInNy = 1;

    // 1. Test all 2D edge half-planes (for CCW polygon in (z, y), outward normal of edge (dz, dy) is (dy, -dz))
    for (let i = 0; i < n; i++) {
      const a = polyZY[i];
      const b = polyZY[(i + 1) % n];
      const ez = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ez, ey);
      if (len < 1e-8) continue;
      const nz = ey / len;
      const ny = -ez / len;
      const signed = (lz - a[0]) * nz + (ly - a[1]) * ny;
      if (signed > 0) inside2D = false;
      if (signed > maxSignedEdge) {
        maxSignedEdge = signed;
        bestInNz = nz;
        bestInNy = ny;
      }
    }

    const insideX = Math.abs(lx) <= hx;
    if (inside2D && insideX) {
      // Strictly inside the 3D convex prism -> push out along minimum penetration face!
      const pen2D = -maxSignedEdge;
      const penX = hx - Math.abs(lx);
      if (penX < pen2D) {
        const sx = lx >= 0 ? 1 : -1;
        return { qx: sx * hx, qy: ly, qz: lz, nx: sx, ny: 0, nz: 0, dist: -penX, inside: true };
      }
      return {
        qx: lx,
        qy: ly + bestInNy * pen2D,
        qz: lz + bestInNz * pen2D,
        nx: 0,
        ny: bestInNy,
        nz: bestInNz,
        dist: -pen2D,
        inside: true
      };
    }

    // Outside: exact closest point is (clamp(lx, -hx, hx), closest2D_y, closest2D_z)!
    const qx = clamp(lx, -hx, hx);
    let qz = lz, qy = ly;
    if (!inside2D) {
      let bestSq = Infinity;
      for (let i = 0; i < n; i++) {
        const a = polyZY[i];
        const b = polyZY[(i + 1) % n];
        const ez = b[0] - a[0];
        const ey = b[1] - a[1];
        const lenSq = ez * ez + ey * ey;
        let t = lenSq > 1e-12 ? ((lz - a[0]) * ez + (ly - a[1]) * ey) / lenSq : 0;
        t = clamp(t, 0, 1);
        const cz = a[0] + t * ez;
        const cy = a[1] + t * ey;
        const dSq = (lz - cz) * (lz - cz) + (ly - cy) * (ly - cy);
        if (dSq < bestSq) {
          bestSq = dSq;
          qz = cz;
          qy = cy;
        }
      }
    }

    const dx = lx - qx;
    const dy = ly - qy;
    const dz = lz - qz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 1e-8) {
      return { qx, qy, qz, nx: dx / dist, ny: dy / dist, nz: dz / dist, dist, inside: false };
    }
    return { qx, qy, qz, nx: 0, ny: 1, nz: 0, dist: 0, inside: false };
  }

  /**
   * Exact closest point & signed distance from 3D point (lx, ly, lz) to an axis-aligned box
   * centered at (0, cy, 0) with half-extents (hx, hy, hz).
   */
  function queryBoxLocal(lx, ly, lz, cy, hx, hy, hz) {
    const ry = ly - cy;
    const qx = clamp(lx, -hx, hx);
    const qy = clamp(ry, -hy, hy);
    const qz = clamp(lz, -hz, hz);
    const dx = lx - qx;
    const dy = ry - qy;
    const dz = lz - qz;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq > 1e-12) {
      const dist = Math.sqrt(distSq);
      return { qx, qy: qy + cy, qz, nx: dx / dist, ny: dy / dist, nz: dz / dist, dist, inside: false };
    }
    // Inside box -> minimum axis exit
    const px = hx - Math.abs(lx);
    const py = hy - Math.abs(ry);
    const pz = hz - Math.abs(lz);
    if (py <= px && py <= pz) {
      const sy = ry >= 0 ? 1 : -1;
      return { qx: lx, qy: cy + sy * hy, qz: lz, nx: 0, ny: sy, nz: 0, dist: -py, inside: true };
    } else if (px <= pz) {
      const sx = lx >= 0 ? 1 : -1;
      return { qx: sx * hx, qy: ly, qz: lz, nx: sx, ny: 0, nz: 0, dist: -px, inside: true };
    }
    const sz = lz >= 0 ? 1 : -1;
    return { qx: lx, qy: ly, qz: sz * hz, nx: 0, ny: 0, nz: sz, dist: -pz, inside: true };
  }

  /**
   * Exact closest point & signed distance from world point (wx, wy, wz) to ANY 3D obstacle.
   * Returns { qx, qy, qz, nx, ny, nz, dist, inside } in WORLD coordinates, or null if far away.
   */
  function queryObstacleWorld(wx, wy, wz, obs, maxQueryDist) {
    const baseY = obs.y || 0;
    const h = obs.h || (obs.type === 'platform' ? 0.014 : 0.10);

    // Fast vertical + horizontal broadphase
    if (wy < baseY - maxQueryDist || wy > baseY + h + maxQueryDist) return null;
    const maxR = Math.max(obs.w || 0.24, obs.d || 0.68, (obs.radius || 0.06) * 2) * 0.72 + maxQueryDist;
    const relX = wx - obs.x;
    const relZ = wz - obs.z;
    if (Math.abs(relX) > maxR || Math.abs(relZ) > maxR) return null;

    if (obs.type === 'cylinder') {
      const r = obs.radius || (obs.w || 0.11) * 0.5;
      const rad = Math.hypot(relX, relZ);
      const ry = wy - (baseY + h * 0.5);
      const hy = h * 0.5;
      const insideR = rad <= r;
      const insideY = Math.abs(ry) <= hy;
      if (insideR && insideY) {
        const penR = r - rad;
        const penY = hy - Math.abs(ry);
        if (penY < penR) {
          const sy = ry >= 0 ? 1 : -1;
          return { qx: wx, qy: baseY + h * 0.5 + sy * hy, qz: wz, nx: 0, ny: sy, nz: 0, dist: -penY, inside: true };
        }
        const nx = rad > 1e-6 ? relX / rad : 1;
        const nz = rad > 1e-6 ? relZ / rad : 0;
        return { qx: obs.x + nx * r, qy: wy, qz: obs.z + nz * r, nx, ny: 0, nz, dist: -penR, inside: true };
      }
      const cr = Math.min(rad, r);
      const qx = rad > 1e-6 ? obs.x + (relX / rad) * cr : obs.x;
      const qz = rad > 1e-6 ? obs.z + (relZ / rad) * cr : obs.z;
      const qy = clamp(wy, baseY, baseY + h);
      const dx = wx - qx, dy = wy - qy, dz = wz - qz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxQueryDist) return null;
      return {
        qx, qy, qz,
        nx: dist > 1e-7 ? dx / dist : 0,
        ny: dist > 1e-7 ? dy / dist : 1,
        nz: dist > 1e-7 ? dz / dist : 0,
        dist,
        inside: false
      };
    }

    if (obs.type === 'cone') {
      const rBase = obs.radius || (obs.w || 0.10) * 0.5;
      const ly = wy - baseY;
      const rad = Math.hypot(relX, relZ);
      // 2D right triangle in (rad, y): (0,0), (rBase,0), (0,h) -> exact closest point in radial plane
      const res = queryExtrudedPoly2D(0, ly, rad, 1.0, [[0, 0], [rBase, 0], [0, h]]);
      if (res.dist > maxQueryDist) return null;
      const urx = rad > 1e-6 ? relX / rad : 1;
      const urz = rad > 1e-6 ? relZ / rad : 0;
      return {
        qx: obs.x + urx * res.qz,
        qy: baseY + res.qy,
        qz: obs.z + urz * res.qz,
        nx: urx * res.nz,
        ny: res.ny,
        nz: urz * res.nz,
        dist: res.dist,
        inside: res.inside
      };
    }

    // Oriented shapes: exact inverse of Three.js rotation.y = rot
    const rot = obs.rot || 0;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const lx = relX * cosR - relZ * sinR;
    const ly = wy - baseY;
    const lz = relX * sinR + relZ * cosR;
    const hx = (obs.w || 0.24) * 0.5;

    let best = null;
    if (obs.type === 'ramp') {
      const hz = (obs.d || 0.34) * 0.5;
      // CCW in (z, y): (-hz,0) -> (+hz,0) -> (+hz,h)
      best = queryExtrudedPoly2D(lx, ly, lz, hx, [[-hz, 0], [hz, 0], [hz, h]]);
    } else if (obs.type === 'prism') {
      const hz = (obs.d || 0.38) * 0.5;
      // CCW in (z, y): (-hz,0) -> (+hz,0) -> (0,h)
      best = queryExtrudedPoly2D(lx, ly, lz, hx, [[-hz, 0], [hz, 0], [0, h]]);
    } else if (obs.type === 'bridge') {
      // Exact 3-part hollow-arch 3D bridge (matches scene3d.js ExtrudeGeometry!)
      const hz = (obs.d || 0.68) * 0.5;
      const deckHalf = hz * 0.36;
      const deckThick = Math.min(0.014, h * 0.35);
      const deckBot = Math.max(0, h - deckThick);

      // Part 1: Entry ramp wedge (-hz,0) -> (-hz+0.04,0) -> (-deckHalf, deckBot) -> (-deckHalf, h)
      const p1 = queryExtrudedPoly2D(lx, ly, lz, hx, [
        [-hz, 0], [-hz + 0.04, 0], [-deckHalf, deckBot], [-deckHalf, h]
      ]);
      // Part 2: Elevated horizontal deck slab [-deckHalf..+deckHalf] x [deckBot..h]
      const p2 = queryBoxLocal(lx, ly, lz, (deckBot + h) * 0.5, hx, (h - deckBot) * 0.5, deckHalf);
      // Part 3: Exit ramp wedge (+deckHalf, deckBot) -> (+hz-0.04, 0) -> (+hz, 0) -> (+deckHalf, h)
      const p3 = queryExtrudedPoly2D(lx, ly, lz, hx, [
        [deckHalf, deckBot], [hz - 0.04, 0], [hz, 0], [deckHalf, h]
      ]);

      best = p1;
      if (p2.dist < best.dist) best = p2;
      if (p3.dist < best.dist) best = p3;
    } else {
      // Box, Wall, or Floating Platform -> exact 3D OBB!
      const hz = (obs.d || 0.10) * 0.5;
      best = queryBoxLocal(lx, ly, lz, h * 0.5, hx, h * 0.5, hz);
    }

    if (!best || best.dist > maxQueryDist) return null;

    // Transform closest point & normal back to WORLD coordinates via Three.js rotation.y = rot
    return {
      qx: obs.x + best.qx * cosR + best.qz * sinR,
      qy: baseY + best.qy,
      qz: obs.z - best.qx * sinR + best.qz * cosR,
      nx: best.nx * cosR + best.nz * sinR,
      ny: best.ny,
      nz: -best.nx * sinR + best.nz * cosR,
      dist: best.dist,
      inside: best.inside
    };
  }

  /**
   * Exact closest point & signed distance from a WORLD point (wx, wy, wz) to Robot B's
   * 4-part exact 3D composite solid body:
   *   1. Chassis + Battery + HC-SR04 OBB
   *   2. Vertical micro:bit PCB OBB
   *   3. Left Flat Wheel Cylinder (axis = local +X, R = 21mm, width = 9mm)
   *   4. Right Flat Wheel Cylinder (axis = local +X, R = 21mm, width = 9mm)
   */
  function queryRobotBodyWorld(wx, wy, wz, robB, maxQueryDist) {
    // Transform world point to Robot B's model-local frame:
    // local = R_B^T * (world - originB)
    const R = robB._R;
    const dx = wx - robB.x;
    const dy = wy - robB.y;
    const dz = wz - robB.z;
    const lx = R[0] * dx + R[3] * dy + R[6] * dz;
    const ly = R[1] * dx + R[4] * dy + R[7] * dz;
    const lz = R[2] * dx + R[5] * dy + R[8] * dz;

    // 1. Main Chassis + Battery + HC-SR04 OBB: x in [-29,29], y in [10,44], z in [-34,49]
    let best = queryBoxLocal(lx, ly, lz - 0.0075, 0.027, 0.029, 0.017, 0.0415);
    best.qz += 0.0075;
    best.partKind = 'chassis';

    // 2. Vertical micro:bit V2 PCB OBB: x in [-25,25], y in [36,69], z in [-2,6]
    const mb = queryBoxLocal(lx, ly, lz - 0.002, 0.0525, 0.025, 0.0165, 0.004);
    mb.qz += 0.002;
    if (mb.dist < best.dist) {
      best = mb;
      best.partKind = 'chassis';
    }

    // 3 & 4. Left & Right Flat Wheel Cylinders (axis along local X!)
    for (let side = -1; side <= 1; side += 2) {
      const wcx = side * WHEEL_X;
      const rx = lx - wcx;
      const ry = ly - WHEEL_Y;
      const rz = lz - WHEEL_Z;
      const rad = Math.hypot(ry, rz);
      const insideX = Math.abs(rx) <= WHEEL_HALF_W;
      const insideR = rad <= WHEEL_RADIUS;
      let res;
      if (insideX && insideR) {
        const penX = WHEEL_HALF_W - Math.abs(rx);
        const penR = WHEEL_RADIUS - rad;
        if (penX < penR) {
          const sx = rx >= 0 ? 1 : -1;
          res = { qx: wcx + sx * WHEEL_HALF_W, qy: ly, qz: lz, nx: sx, ny: 0, nz: 0, dist: -penX, inside: true };
        } else {
          const ny = rad > 1e-6 ? ry / rad : 0;
          const nz = rad > 1e-6 ? rz / rad : 1;
          res = { qx: lx, qy: WHEEL_Y + ny * WHEEL_RADIUS, qz: WHEEL_Z + nz * WHEEL_RADIUS, nx: 0, ny, nz, dist: -penR, inside: true };
        }
      } else {
        const qx = wcx + clamp(rx, -WHEEL_HALF_W, WHEEL_HALF_W);
        const cr = Math.min(rad, WHEEL_RADIUS);
        const qy = WHEEL_Y + (rad > 1e-6 ? (ry / rad) * cr : 0);
        const qz = WHEEL_Z + (rad > 1e-6 ? (rz / rad) * cr : 0);
        const ddx = lx - qx, ddy = ly - qy, ddz = lz - qz;
        const dist = Math.hypot(ddx, ddy, ddz);
        res = {
          qx, qy, qz,
          nx: dist > 1e-7 ? ddx / dist : side,
          ny: dist > 1e-7 ? ddy / dist : 0,
          nz: dist > 1e-7 ? ddz / dist : 0,
          dist,
          inside: false
        };
      }
      if (res.dist < best.dist) {
        best = res;
        best.partKind = 'wheel';
      }
    }

    if (best.dist > maxQueryDist) return null;

    // Transform closest point & normal from Robot B local -> WORLD
    return {
      qx: robB.x + R[0] * best.qx + R[1] * best.qy + R[2] * best.qz,
      qy: robB.y + R[3] * best.qx + R[4] * best.qy + R[5] * best.qz,
      qz: robB.z + R[6] * best.qx + R[7] * best.qy + R[8] * best.qz,
      nx: R[0] * best.nx + R[1] * best.ny + R[2] * best.nz,
      ny: R[3] * best.nx + R[4] * best.ny + R[5] * best.nz,
      nz: R[6] * best.nx + R[7] * best.ny + R[8] * best.nz,
      dist: best.dist,
      inside: best.inside,
      partKind: best.partKind
    };
  }

  /**
   * Compute the exact deepest rim point on a robot's flat wheel cylinder toward a target direction u.
   * Wheel center Cw, wheel axle unit vector Aw, ring radius WHEEL_RING_R (16.5mm), tube radius 4.5mm.
   */
  function projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, ux, uy, uz) {
    // Project direction u onto the wheel's rotation plane (perpendicular to axle A)
    const dot = ux * axX + uy * axY + uz * axZ;
    let px = ux - dot * axX;
    let py = uy - dot * axY;
    let pz = uz - dot * axZ;
    const len = Math.hypot(px, py, pz);
    if (len < 1e-4) return null; // Target is purely along wheel axle (handled by flat-side rim points)
    const s = WHEEL_RING_R / len;
    return { x: cwX + px * s, y: cwY + py * s, z: cwZ + pz * s };
  }

  // ===========================================================================
  // Maqueen 6-DOF Rigid-Body Physics Class
  // ===========================================================================
  class MaqueenPhysics {
    constructor(options = {}) {
      this.params = {
        mass: 0.1275,           // kg (75.55g chassis + 9g micro:bit + 34.5g 3xAAA + 8.5g HC-SR04)
        wheelDiameter: 0.042,   // 42 mm ABS + silicone tire
        trackWidth: 0.074,      // 74 mm center-to-center between drive wheels
        chassisLength: 0.085,   // 85 mm
        chassisWidth: 0.081,    // 81 mm
        cogHeight: 0.024,       // 24 mm CoM height
        wheelbase: 0.036,       // 36 mm drive axle to front POM ball caster
        irForwardOffset: 0.026, // 26 mm ahead of drive axle
        irHalfSpacing: 0.00725, // 14.5 mm center-to-center spacing
        irSpotRadius: 0.00175,  // 3.5 mm optical spot radius
        ultrasonicOffset: 0.041,// 41 mm ahead of drive axle
        batteryVoltage: 4.5,    // V (3.5V - 5.0V)
        pwmDeadzone: 24,        // PWM below 24 stalls due to N20 static friction
        motorTau: 0.070,        // s (rotor + 1:150 gearbox response time)
        motorAsymmetry: 0.028,  // +2.8% realistic M1/M2 manufacturing spread
        grip: 0.85,             // High-grip silicone tire traction
        lateralGripRatio: 0.72, // Crisp cornering with realistic drift at high speed
        rollingDrag: 0.028,     // Caster wheel + gearbox rolling resistance
        arenaHalfSize: 0.98     // 2.0m x 2.0m arena (with 2cm margin)
      };
      Object.assign(this.params, options);

      this._R = new Float64Array(9);
      this._invIWorld = new Float64Array(9);
      this.recomputeDerived();
      this.reset(0, 0, Math.PI / 2);
    }

    recomputeDerived() {
      const p = this.params;
      this.wheelRadius = p.wheelDiameter * 0.5;
      this.invMass = 1 / Math.max(0.04, p.mass);

      // True 3D principal moments of inertia around CoM (kg * m^2)
      const h = 0.052;
      const w = p.chassisWidth;
      const l = p.chassisLength;
      this.Ix = (1 / 12) * p.mass * (h * h + l * l) * 1.28; // Pitch inertia
      this.Iy = (1 / 12) * p.mass * (w * w + l * l) * 1.38; // Yaw inertia
      this.Iz = (1 / 12) * p.mass * (w * w + h * h) * 1.25; // Roll inertia
      this.invIx = 1 / this.Ix;
      this.invIy = 1 / this.Iy;
      this.invIz = 1 / this.Iz;
    }

    setParam(key, value) {
      if (key in this.params) {
        this.params[key] = value;
        this.recomputeDerived();
      }
    }

    reset(x = 0, z = 0, theta = Math.PI / 2, y = 0) {
      // Model origin (ground under axle midpoint)
      this.x = x;
      this.y = y;
      this.z = z;
      this.theta = theta;

      // Unit quaternion for upright yaw = theta around +Y
      const half = theta * 0.5;
      this.qx = 0;
      this.qy = Math.sin(half);
      this.qz = 0;
      this.qw = Math.cos(half);
      this._updateTransformsFromOrigin();

      // 3D Linear velocity of CoM (m/s)
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      // 3D Angular velocity in world frame (rad/s)
      this.wx = 0;
      this.wy = 0;
      this.wz = 0;
      this.omega = 0;

      // Body-frame telemetry
      this.vForward = 0;
      this.vLateral = 0;
      this.pitch = 0;
      this.roll = 0;

      // Motor commands (-255..+255)
      this.cmdLeft = 0;
      this.cmdRight = 0;
      this.brakeLeft = true;
      this.brakeRight = true;

      // Wheel spin state
      this.wheelOmegaL = 0;
      this.wheelOmegaR = 0;
      this.wheelAngleL = 0;
      this.wheelAngleR = 0;
      this.backlashL = 0;
      this.backlashR = 0;

      this.effectiveVoltage = this.params.batteryVoltage;
      this.grounded = true;
      this.flipped = false;
      this.onStructure = false;
      this.currentStructure = null;
      this.colliding = false;
      this.slipMagnitude = 0;
      this.lastImpactSpeed = 0;
      this.lastLandImpact = 0;
      this.justFlipped = false;
      this.simTime = 0;
      this.accumulator = 0;

      // Sensors
      this.irLeft = 1;
      this.irRight = 1;
      this.irLeftLum = 1.0;
      this.irRightLum = 1.0;
      this.ultrasonicCm = 500;
      this.ultrasonicHitPoint = null;

      // Peripherals
      this.ledLeft = false;
      this.ledRight = false;
      this.neopixels = [0x000000, 0x000000, 0x000000, 0x000000];
      this.servo1 = 90;
      this.servo2 = 90;
    }

    /**
     * Place robot upright at (x, y, z, theta) — used when user drags/rotates robot with mouse.
     */
    setPose(x, y, z, theta) {
      const half = theta * 0.5;
      this.x = x;
      this.y = Math.max(0, y || 0);
      this.z = z;
      this.theta = theta;
      this.qx = 0;
      this.qy = Math.sin(half);
      this.qz = 0;
      this.qw = Math.cos(half);
      this.vx = this.vy = this.vz = 0;
      this.wx = this.wy = this.wz = 0;
      this.omega = 0;
      this.flipped = false;
      this.pitch = 0;
      this.roll = 0;
      this._updateTransformsFromOrigin();
    }

    /**
     * Set exact 3D quaternion & CoM/origin pose (used for LAN synchronization).
     */
    setQuaternionPose(x, y, z, qx, qy, qz, qw) {
      const len = Math.hypot(qx, qy, qz, qw) || 1;
      this.x = x;
      this.y = y;
      this.z = z;
      this.qx = qx / len;
      this.qy = qy / len;
      this.qz = qz / len;
      this.qw = qw / len;
      this._updateTransformsFromOrigin();
      this._syncDerivedAngles();
    }

    _updateTransformsFromOrigin() {
      quatToMat3(this.qx, this.qy, this.qz, this.qw, this._R);
      const R = this._R;
      this.px = this.x + R[0] * COM_X + R[1] * COM_Y + R[2] * COM_Z;
      this.py = this.y + R[3] * COM_X + R[4] * COM_Y + R[5] * COM_Z;
      this.pz = this.z + R[6] * COM_X + R[7] * COM_Y + R[8] * COM_Z;
      computeWorldInvInertia(R, this.invIx, this.invIy, this.invIz, this._invIWorld);
    }

    _updateOriginFromCoM() {
      quatToMat3(this.qx, this.qy, this.qz, this.qw, this._R);
      const R = this._R;
      this.x = this.px - (R[0] * COM_X + R[1] * COM_Y + R[2] * COM_Z);
      this.y = this.py - (R[3] * COM_X + R[4] * COM_Y + R[5] * COM_Z);
      this.z = this.pz - (R[6] * COM_X + R[7] * COM_Y + R[8] * COM_Z);
      computeWorldInvInertia(R, this.invIx, this.invIy, this.invIz, this._invIWorld);
    }

    _syncDerivedAngles() {
      const R = this._R;
      // Forward vector in world = column 2 of R = (R[2], R[5], R[8])
      // Up vector in world = column 1 of R = (R[1], R[4], R[7])
      // Left vector in world = column 0 of R = (R[0], R[3], R[6])
      const fx = R[2], fy = R[5], fz = R[8];
      const lx = R[0], ly = R[3], lz = R[6];
      const uy = R[4];

      if (Math.hypot(fx, fz) > 0.15) {
        this.theta = Math.atan2(fx, fz);
      }
      this.pitch = -Math.asin(clamp(fy, -1, 1));
      this.roll = Math.atan2(ly, uy);

      const wasFlipped = this.flipped;
      // Truly flipped when local +Y up-axis tilts past ~74 deg (uy < 0.28)
      this.flipped = uy < 0.28;
      if (!wasFlipped && this.flipped) {
        this.justFlipped = true;
      }

      // Body-frame telemetry velocities
      this.vForward = this.vx * fx + this.vy * fy + this.vz * fz;
      this.vLateral = this.vx * lx + this.vy * ly + this.vz * lz;
      this.omega = this.wy;
      this.slipMagnitude = Math.abs(this.vLateral);
    }

    localToWorld(lx, ly, lz) {
      const R = this._R;
      return {
        x: this.x + R[0] * lx + R[1] * ly + R[2] * lz,
        y: this.y + R[3] * lx + R[4] * ly + R[5] * lz,
        z: this.z + R[6] * lx + R[7] * ly + R[8] * lz
      };
    }

    getWorldPointFromLocal(lx, lz) {
      const R = this._R;
      return {
        x: this.x + R[0] * lx + R[2] * lz,
        z: this.z + R[6] * lx + R[8] * lz
      };
    }

    getIRSensorWorldPositions() {
      const p = this.params;
      return {
        left: this.getWorldPointFromLocal(+p.irHalfSpacing, p.irForwardOffset),
        right: this.getWorldPointFromLocal(-p.irHalfSpacing, p.irForwardOffset)
      };
    }

    setMotor(index, dir, speed) {
      const clamped = Math.max(0, Math.min(255, Math.round(speed || 0)));
      const signed = dir === 1 ? -clamped : clamped;
      if (index === 0 || index === 2) {
        this.cmdLeft = signed;
        this.brakeLeft = (clamped === 0);
      }
      if (index === 1 || index === 2) {
        this.cmdRight = signed;
        this.brakeRight = (clamped === 0);
      }
    }

    stopMotor(index) {
      if (index === 0 || index === 2) {
        this.cmdLeft = 0;
        this.brakeLeft = true;
      }
      if (index === 1 || index === 2) {
        this.cmdRight = 0;
        this.brakeRight = true;
      }
    }

    pwmToTargetWheelOmega(signedPwm, asymFactor) {
      const p = this.params;
      const absPwm = Math.abs(signedPwm);
      if (absPwm < p.pwmDeadzone) return 0;
      const u = (absPwm - p.pwmDeadzone) / (255 - p.pwmDeadzone);
      const eff = Math.pow(u, 0.82);
      const vEff = this.effectiveVoltage || p.batteryVoltage;
      const voltageScale = Math.max(0.2, (vEff - 0.6) / (4.5 - 0.6));
      const maxRpmLoaded = 122 * voltageScale * asymFactor;
      const maxOmega = (maxRpmLoaded * 2 * Math.PI) / 60;
      return Math.sign(signedPwm) * eff * maxOmega;
    }

    /**
     * Backward-compatible single-robot step (used by Step button & standalone tests).
     */
    step(frameDt, trackSampler, obstacles, otherRobots = null) {
      MaqueenPhysics.stepWorld([this], frameDt, trackSampler, obstacles, otherRobots);
    }

    stepPassive(frameDt, trackSampler, obstacles, otherRobots = null) {
      this.cmdLeft = 0;
      this.cmdRight = 0;
      this.brakeLeft = true;
      this.brakeRight = true;
      MaqueenPhysics.stepWorld([this], frameDt, trackSampler, obstacles, otherRobots);
    }

    /**
     * Query the highest drivable surface Y at world (x, z) so Reset Pos or mouse drag
     * places a robot cleanly ON TOP of a ramp/bridge/platform instead of inside it.
     */
    static getSurfaceTopAt(x, z, obstacles) {
      if (!obstacles || !obstacles.length) return 0;
      let topY = 0;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        const hit = queryObstacleWorld(x, 0.5, z, obs, 1.0);
        if (hit && hit.ny > 0.35 && Math.hypot(hit.qx - x, hit.qz - z) < 0.025) {
          if (hit.qy > topY) topY = hit.qy;
        }
      }
      return topY;
    }

    /**
     * Backward-compatible no-op: robot-to-robot collisions are now solved inside stepWorld at 240 Hz!
     * (Still callable directly in tests with a small dt.)
     */
    static resolveRobotCollisions(robots) {
      if (robots && robots.length > 1) {
        MaqueenPhysics._stepSubstep(robots, FIXED_DT, []);
      }
      return [];
    }

    // =========================================================================
    // UNIFIED 240 Hz 6-DOF RIGID-BODY WORLD STEP + PGS SOLVER
    // =========================================================================
    static stepWorld(robots, frameDt, trackSampler = null, obstacles = null, allRobotsForSensors = null) {
      if (!robots || !robots.length) return;
      const clampedDt = Math.min(0.05, Math.max(0.0005, frameDt));

      // Use shared accumulator on first robot (or fixed substep count) so ALL robots step in lockstep!
      const ref = robots[0];
      ref.accumulator = (ref.accumulator || 0) + clampedDt;
      let steps = 0;
      while (ref.accumulator >= FIXED_DT && steps < 12) {
        MaqueenPhysics._stepSubstep(robots, FIXED_DT, obstacles);
        ref.accumulator -= FIXED_DT;
        steps++;
      }

      const sensorRobots = allRobotsForSensors || robots;
      for (let i = 0; i < robots.length; i++) {
        robots[i].updateSensors(trackSampler, obstacles, sensorRobots);
      }
    }

    static _stepSubstep(robots, dt, obstacles) {
      const obsList = obstacles || [];
      const contacts = [];

      // 1. Pre-step: motor dynamics, gravity, air damping, reset per-substep flags
      for (let i = 0; i < robots.length; i++) {
        const r = robots[i];
        r.simTime += dt;
        const p = r.params;

        // Battery voltage sag under load
        const loadRatio = (Math.abs(r.cmdLeft) + Math.abs(r.cmdRight)) / 510;
        const targetVolt = Math.max(3.2, p.batteryVoltage - 0.30 * loadRatio * loadRatio);
        r.effectiveVoltage += (targetVolt - r.effectiveVoltage) * (1 - Math.exp(-dt / 0.04));

        // Motor + 1:150 gearbox response (real brushed DC back-EMF adds to voltage on sudden reversal!)
        const asymL = 1 - p.motorAsymmetry * 0.5;
        const asymR = 1 + p.motorAsymmetry * 0.5;
        const targetL = r.pwmToTargetWheelOmega(r.cmdLeft, asymL);
        const targetR = r.pwmToTargetWheelOmega(r.cmdRight, asymR);
        const revL = (targetL > 2 && r.wheelOmegaL < -2);
        const revR = (targetR > 2 && r.wheelOmegaR < -2);
        const tauL = revL ? p.motorTau * 0.22 : (r.brakeLeft ? p.motorTau * 0.65 : p.motorTau);
        const tauR = revR ? p.motorTau * 0.22 : (r.brakeRight ? p.motorTau * 0.65 : p.motorTau);
        r.wheelOmegaL += (targetL - r.wheelOmegaL) * (1 - Math.exp(-dt / tauL));
        r.wheelOmegaR += (targetR - r.wheelOmegaR) * (1 - Math.exp(-dt / tauR));
        r._reversingSurge = (revL && revR) ? 1.85 : 1.0;
        // Authentic brushed-DC back-EMF reversal kick on rear axle lifts nose cleanly on reverse->forward slam!
        if (revL && revR && r._wheelGroundedCount >= 2 && !r.flipped) {
          const R = r._R;
          // Negative local +X pitch torque -> nose pitches UP smoothly!
          const kick = -11.5 * dt;
          r.wx += R[0] * kick;
          r.wy += R[3] * kick;
          r.wz += R[6] * kick;
        }

        // Visual wheel spin
        r.wheelAngleL += r.wheelOmegaL * dt;
        r.wheelAngleR += r.wheelOmegaR * dt;

        // Real gravity on CoM
        r.vy -= GRAVITY * dt;

        // Light aerodynamic / internal damping (keeps air tumbling realistic, never freezes movement)
        const linDamp = Math.exp(-0.18 * dt);
        const angDamp = Math.exp(-0.85 * dt);
        r.vx *= linDamp; r.vy *= linDamp; r.vz *= linDamp;
        r.wx *= angDamp; r.wy *= angDamp; r.wz *= angDamp;

        r._prevGrounded = r.grounded;
        r._wheelGroundedCount = 0;
        r._anyContact = false;
        r.colliding = false;
        r.onStructure = false;
        r._supportObs = null;
        r._updateOriginFromCoM();
      }

      // 2. Generate ALL 3D World Contacts for each robot
      for (let i = 0; i < robots.length; i++) {
        MaqueenPhysics._collectWorldContacts(robots[i], obsList, contacts);
      }

      // 3. Generate ALL 3D Robot-to-Robot Contacts (exact 4-part flat-wheel + OBB bodies!)
      for (let i = 0; i < robots.length; i++) {
        for (let j = i + 1; j < robots.length; j++) {
          MaqueenPhysics._collectRobotPairContacts(robots[i], robots[j], contacts);
        }
      }

      // 4. Precompute effective masses & tangent frames for every contact
      for (let k = 0; k < contacts.length; k++) {
        MaqueenPhysics._prepareContact(contacts[k], dt);
      }

      // 5. Projected Gauss-Seidel (Sequential Impulse) Velocity Solver
      for (let iter = 0; iter < PGS_ITERATIONS; iter++) {
        for (let k = 0; k < contacts.length; k++) {
          MaqueenPhysics._solveContactVelocity(contacts[k]);
        }
      }

      // 6. Split-Impulse Direct Position Correction (resolves penetration with ZERO fake bounce!)
      for (let k = 0; k < contacts.length; k++) {
        MaqueenPhysics._solveContactPosition(contacts[k]);
      }

      // 7. Integrate CoM positions & Quaternions + post-step telemetry & audio triggers
      for (let i = 0; i < robots.length; i++) {
        const r = robots[i];

        // Velocity safety clamps (guarantees zero NaN / numerical blow-up)
        const vMag = Math.hypot(r.vx, r.vy, r.vz);
        if (vMag > 3.5) {
          const s = 3.5 / vMag;
          r.vx *= s; r.vy *= s; r.vz *= s;
        }
        const wMag = Math.hypot(r.wx, r.wy, r.wz);
        if (wMag > 16.0) {
          const s = 16.0 / wMag;
          r.wx *= s; r.wy *= s; r.wz *= s;
        }

        r.grounded = r._anyContact;
        r.currentStructure = r._supportObs;

        // Clean resting sleep clamp when commanded stopped and settled
        const stoppedCmd = Math.abs(r.cmdLeft) < r.params.pwmDeadzone && Math.abs(r.cmdRight) < r.params.pwmDeadzone;
        if (r.grounded && stoppedCmd && vMag < 0.004 && wMag < 0.04) {
          r.vx *= 0.7; r.vz *= 0.7;
          if (Math.abs(r.vy) < 0.005) r.vy = 0;
          r.wx *= 0.7; r.wy *= 0.7; r.wz *= 0.7;
        }

        // Integrate CoM position
        r.px += r.vx * dt;
        r.py += r.vy * dt;
        r.pz += r.vz * dt;

        // Hard safety floor for CoM (never tunnels below floor even under extreme forces)
        if (r.py < 0.008) {
          r.py = 0.008;
          if (r.vy < 0) r.vy = 0;
        }
        const lim = r.params.arenaHalfSize - 0.030;
        if (r.px > lim) { r.px = lim; if (r.vx > 0) r.vx = 0; }
        if (r.px < -lim) { r.px = -lim; if (r.vx < 0) r.vx = 0; }
        if (r.pz > lim) { r.pz = lim; if (r.vz > 0) r.vz = 0; }
        if (r.pz < -lim) { r.pz = -lim; if (r.vz < 0) r.vz = 0; }

        // Integrate Unit Quaternion: dq/dt = 0.5 * (0, wx, wy, wz) * q
        const qx = r.qx, qy = r.qy, qz = r.qz, qw = r.qw;
        const hdt = 0.5 * dt;
        const nqx = qx + hdt * ( r.wx * qw + r.wy * qz - r.wz * qy);
        const nqy = qy + hdt * (-r.wx * qz + r.wy * qw + r.wz * qx);
        const nqz = qz + hdt * ( r.wx * qy - r.wy * qx + r.wz * qw);
        const nqw = qw + hdt * (-r.wx * qx - r.wy * qy - r.wz * qz);
        const qLen = Math.hypot(nqx, nqy, nqz, nqw) || 1;
        r.qx = nqx / qLen;
        r.qy = nqy / qLen;
        r.qz = nqz / qLen;
        r.qw = nqw / qLen;

        r._updateOriginFromCoM();
        r._syncDerivedAngles();
      }
    }

    // =========================================================================
    // Contact Generation: Robot vs World (Floor, Walls, Obstacles)
    // =========================================================================
    static _collectWorldContacts(rob, obsList, contacts) {
      const R = rob._R;
      const p = rob.params;
      const lim = p.arenaHalfSize;

      // Wheel axle direction in world = local +X = (R[0], R[3], R[6])
      const axX = R[0], axY = R[3], axZ = R[6];
      // Robot forward direction in world = local +Z = (R[2], R[5], R[8])
      const fwX = R[2], fwY = R[5], fwZ = R[8];
      // Robot up direction in world = local +Y = (R[1], R[4], R[7])
      const upX = R[1], upY = R[4], upZ = R[7];

      const pushWorldContact = (cx, cy, cz, nx, ny, nz, pen, mu, isWheel, wheelSide, onStruct, obsRef) => {
        if (pen <= 0) return;
        rob._anyContact = true;
        if (onStruct && ny > 0.35) {
          rob.onStructure = true;
          if (!rob._supportObs) rob._supportObs = obsRef;
        }
        if (isWheel && ny > 0.30) {
          rob._wheelGroundedCount++;
        }
        if (Math.abs(ny) < 0.55) {
          rob.colliding = true;
        }
        contacts.push({
          a: rob,
          b: null, // Static world
          cx, cy, cz,
          nx, ny, nz,
          pen,
          mu,
          isWheel,
          wheelSide,
          onStruct,
          isRobotPair: false,
          jn: 0, jt1: 0, jt2: 0
        });
      };

      // A. Left & Right Flat Wheel Cylinders (Exact Wheel-Disk Rim Projection!)
      for (let side = 0; side < 2; side++) {
        const sgn = side === 0 ? +1 : -1; // 0 = Left (+X), 1 = Right (-X)
        const cwX = rob.x + R[0] * (sgn * WHEEL_X) + R[1] * WHEEL_Y;
        const cwY = rob.y + R[3] * (sgn * WHEEL_X) + R[4] * WHEEL_Y;
        const cwZ = rob.z + R[6] * (sgn * WHEEL_X) + R[7] * WHEEL_Y;

        // 1. Floor (y = 0)
        if (cwY < WHEEL_RADIUS + 0.004) {
          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, 0, -1, 0);
          if (rim) {
            const pen = WHEEL_TUBE_R - rim.y;
            if (pen > 0) {
              pushWorldContact(rim.x, 0, rim.z, 0, 1, 0, pen, p.grip, true, side, false, null);
            }
          } else {
            // Wheel is lying flat on its side on the floor -> 2 opposite rim points for flat resting stability
            const pen = WHEEL_TUBE_R - cwY;
            if (pen > 0) {
              pushWorldContact(cwX + fwX * WHEEL_RING_R, 0, cwZ + fwZ * WHEEL_RING_R, 0, 1, 0, pen, 0.55, false, -1, false, null);
              pushWorldContact(cwX - fwX * WHEEL_RING_R, 0, cwZ - fwZ * WHEEL_RING_R, 0, 1, 0, pen, 0.55, false, -1, false, null);
            }
          }
        }

        // 2. Arena 4 Perimeter Walls
        if (cwX + WHEEL_RADIUS > lim) {
          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, 1, 0, 0) || { x: cwX, y: cwY, z: cwZ };
          const pen = (rim.x + WHEEL_TUBE_R) - lim;
          if (pen > 0) pushWorldContact(lim, rim.y, rim.z, -1, 0, 0, pen, 0.45, false, -1, false, null);
        }
        if (cwX - WHEEL_RADIUS < -lim) {
          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, -1, 0, 0) || { x: cwX, y: cwY, z: cwZ };
          const pen = -lim - (rim.x - WHEEL_TUBE_R);
          if (pen > 0) pushWorldContact(-lim, rim.y, rim.z, 1, 0, 0, pen, 0.45, false, -1, false, null);
        }
        if (cwZ + WHEEL_RADIUS > lim) {
          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, 0, 0, 1) || { x: cwX, y: cwY, z: cwZ };
          const pen = (rim.z + WHEEL_TUBE_R) - lim;
          if (pen > 0) pushWorldContact(rim.x, rim.y, lim, 0, 0, -1, pen, 0.45, false, -1, false, null);
        }
        if (cwZ - WHEEL_RADIUS < -lim) {
          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, 0, 0, -1) || { x: cwX, y: cwY, z: cwZ };
          const pen = -lim - (rim.z - WHEEL_TUBE_R);
          if (pen > 0) pushWorldContact(rim.x, rim.y, -lim, 0, 0, 1, pen, 0.45, false, -1, false, null);
        }

        // 3. All 3D Obstacles (Exact Wheel-Disk Projection!)
        for (let oi = 0; oi < obsList.length; oi++) {
          const obs = obsList[oi];
          const cHit = queryObstacleWorld(cwX, cwY, cwZ, obs, WHEEL_RADIUS + 0.008);
          if (!cHit) continue;

          // Direction from wheel center toward closest obstacle surface
          let ux = cHit.qx - cwX;
          let uy = cHit.qy - cwY;
          let uz = cHit.qz - cwZ;
          if (cHit.inside) { ux = -cHit.nx; uy = -cHit.ny; uz = -cHit.nz; }
          const uLen = Math.hypot(ux, uy, uz);
          if (uLen > 1e-6) { ux /= uLen; uy /= uLen; uz /= uLen; }
          else { ux = -cHit.nx; uy = -cHit.ny; uz = -cHit.nz; }

          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, ux, uy, uz);
          if (rim) {
            const rHit = queryObstacleWorld(rim.x, rim.y, rim.z, obs, WHEEL_TUBE_R + 0.004);
            if (rHit && rHit.dist < WHEEL_TUBE_R) {
              const pen = WHEEL_TUBE_R - rHit.dist;
              const isDrivStruct = (obs.type === 'bridge' || obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'platform');
              const isFlatStepObs = (obs.type === 'platform' || obs.type === 'box' || obs.type === 'wall');
              // Spinning rubber tire tread grips ANY surface contacting the tire circumference (including stair edges!)
              const axleDotN = Math.abs(axX * rHit.nx + axY * rHit.ny + axZ * rHit.nz);
              const treadDrive = axleDotN < 0.65 && rHit.ny > -0.15;
              const obsTop = (obs.y || 0) + (obs.h || (obs.type === 'platform' ? 0.014 : 0.10));
              const stepAboveWheel = obsTop - (cwY - WHEEL_RADIUS);
              const isClimbableStep = isFlatStepObs && axleDotN < 0.35 && stepAboveWheel > 0.002 && stepAboveWheel <= 0.019 && rHit.ny > 0.04 && rHit.ny < 0.88;
              // Real soft silicone-rubber tire deforms around stair corners & grips rough bridge/ramp surfaces!
              let mu = isDrivStruct ? Math.max(1.55, p.grip * 1.90) : Math.max(1.05, p.grip * 1.25);
              if (isClimbableStep) {
                mu = Math.max(mu, 3.25);
              }
              pushWorldContact(
                rHit.qx, rHit.qy, rHit.qz,
                rHit.nx, rHit.ny, rHit.nz,
                pen, mu, treadDrive, side, isDrivStruct || isClimbableStep, obs
              );
            }
          } else if (cHit.dist < WHEEL_TUBE_R) {
            // Wheel flat face pressing directly against obstacle side wall
            pushWorldContact(
              cHit.qx, cHit.qy, cHit.qz,
              cHit.nx, cHit.ny, cHit.nz,
              WHEEL_TUBE_R - cHit.dist, 0.55, false, -1, false, obs
            );
          }
        }
      }

      // B. Multi-Point 3D Hull Spheres (Front Ball Caster + Chassis + Battery + HC-SR04 + micro:bit)
      for (let hi = 0; hi < HULL_POINTS.length; hi++) {
        const hp = HULL_POINTS[hi];
        const wx = rob.x + R[0] * hp.lx + R[1] * hp.ly + R[2] * hp.lz;
        const wy = rob.y + R[3] * hp.lx + R[4] * hp.ly + R[5] * hp.lz;
        const wz = rob.z + R[6] * hp.lx + R[7] * hp.ly + R[8] * hp.lz;
        const rad = hp.r;

        // Floor
        if (wy < rad) {
          pushWorldContact(wx, 0, wz, 0, 1, 0, rad - wy, hp.mu, false, -1, false, null);
        }
        // Arena Walls
        if (wx + rad > lim) pushWorldContact(lim, wy, wz, -1, 0, 0, wx + rad - lim, 0.40, false, -1, false, null);
        if (wx - rad < -lim) pushWorldContact(-lim, wy, wz, 1, 0, 0, -lim - (wx - rad), 0.40, false, -1, false, null);
        if (wz + rad > lim) pushWorldContact(wx, wy, lim, 0, 0, -1, wz + rad - lim, 0.40, false, -1, false, null);
        if (wz - rad < -lim) pushWorldContact(wx, wy, -lim, 0, 0, 1, -lim - (wz - rad), 0.40, false, -1, false, null);

        // Obstacles
        for (let oi = 0; oi < obsList.length; oi++) {
          const obs = obsList[oi];
          const hit = queryObstacleWorld(wx, wy, wz, obs, rad + 0.002);
          if (hit && hit.dist < rad) {
            const isDrivStruct = (obs.type === 'bridge' || obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'platform');
            let nx = hit.nx, ny = hit.ny, nz = hit.nz;
            // Curved caster & lower PCB lip bevel: lets upright robot glide onto low stair steps (<= 19mm)
            // so the 42mm rubber drive wheels can reach and climb staircases (forward or reverse!), while tall slabs (>= 25mm) block solidly!
            const isLowerLip = (hp.kind === 'caster') || (hp.kind === 'chassis' && Math.abs(hp.lz) > 0.02);
            if (isLowerLip && ny < 0.35 && !rob.flipped && R[4] > 0.55 && obs.type !== 'cone' && obs.type !== 'cylinder') {
              const obsTop = (obs.y || 0) + (obs.h || (obs.type === 'platform' ? 0.014 : 0.10));
              const localGroundY = wy - hp.ly;
              const stepHeight = obsTop - localGroundY;
              if (stepHeight > 0.002 && stepHeight <= 0.019) {
                const bx = nx * 0.52;
                const by = Math.max(ny, 0.85);
                const bz = nz * 0.52;
                const bLen = Math.hypot(bx, by, bz) || 1;
                nx = bx / bLen; ny = by / bLen; nz = bz / bLen;
              }
            }
            pushWorldContact(
              hit.qx, hit.qy, hit.qz,
              nx, ny, nz,
              rad - hit.dist, hp.mu, false, -1, isDrivStruct, obs
            );
          }
        }
      }
    }

    // =========================================================================
    // Contact Generation: Robot A <-> Robot B (Exact 4-Part Flat-Wheel + OBB)
    // =========================================================================
    static _collectRobotPairContacts(a, b, contacts) {
      // Fast 3D bounding-sphere broadphase (max radius ~0.075 m -> pair dist 0.15 m)
      const dx = b.px - a.px;
      const dy = b.py - a.py;
      const dz = b.pz - a.pz;
      if (dx * dx + dy * dy + dz * dz > 0.155 * 0.155) return;

      const testOneWay = (src, dst) => {
        const R = src._R;
        const axX = R[0], axY = R[3], axZ = R[6];

        // 1. Source Robot's 2 Flat Wheel Cylinders vs Destination Robot's exact 4-part 3D body
        for (let side = 0; side < 2; side++) {
          const sgn = side === 0 ? +1 : -1;
          const cwX = src.x + R[0] * (sgn * WHEEL_X) + R[1] * WHEEL_Y;
          const cwY = src.y + R[3] * (sgn * WHEEL_X) + R[4] * WHEEL_Y;
          const cwZ = src.z + R[6] * (sgn * WHEEL_X) + R[7] * WHEEL_Y;

          const cHit = queryRobotBodyWorld(cwX, cwY, cwZ, dst, WHEEL_RADIUS + 0.006);
          if (!cHit) continue;

          let ux = cHit.qx - cwX, uy = cHit.qy - cwY, uz = cHit.qz - cwZ;
          if (cHit.inside) { ux = -cHit.nx; uy = -cHit.ny; uz = -cHit.nz; }
          const uLen = Math.hypot(ux, uy, uz);
          if (uLen > 1e-6) { ux /= uLen; uy /= uLen; uz /= uLen; }
          else { ux = -cHit.nx; uy = -cHit.ny; uz = -cHit.nz; }

          const rim = projectWheelRimPoint(cwX, cwY, cwZ, axX, axY, axZ, ux, uy, uz);
          const testPt = rim || { x: cwX, y: cwY, z: cwZ };
          const rHit = queryRobotBodyWorld(testPt.x, testPt.y, testPt.z, dst, WHEEL_TUBE_R + 0.002);
          if (rHit && rHit.dist < WHEEL_TUBE_R) {
            const pen = WHEEL_TUBE_R - rHit.dist;
            src.colliding = true;
            dst.colliding = true;
            const axleDotN = Math.abs(axX * rHit.nx + axY * rHit.ny + axZ * rHit.nz);
            // If wheel tread lands ON TOP of opponent's chassis, tire traction actually drives up onto them!
            const treadDrive = axleDotN < 0.65 && rHit.ny > 0.45;
            const mu = rHit.partKind === 'wheel' ? 0.92 : 0.78;
            contacts.push({
              a: src,
              b: dst,
              cx: rHit.qx, cy: rHit.qy, cz: rHit.qz,
              nx: rHit.nx, ny: rHit.ny, nz: rHit.nz, // Points from dst -> src!
              pen,
              mu,
              isWheel: treadDrive,
              wheelSide: treadDrive ? side : -1,
              onStruct: false,
              isRobotPair: true,
              jn: 0, jt1: 0, jt2: 0
            });
          }
        }

        // 2. Source Robot's Hull Spheres vs Destination Robot's exact 4-part 3D body
        for (let hi = 0; hi < HULL_POINTS.length; hi++) {
          const hp = HULL_POINTS[hi];
          const wx = src.x + R[0] * hp.lx + R[1] * hp.ly + R[2] * hp.lz;
          const wy = src.y + R[3] * hp.lx + R[4] * hp.ly + R[5] * hp.lz;
          const wz = src.z + R[6] * hp.lx + R[7] * hp.ly + R[8] * hp.lz;
          const hit = queryRobotBodyWorld(wx, wy, wz, dst, hp.r + 0.002);
          if (hit && hit.dist < hp.r) {
            src.colliding = true;
            dst.colliding = true;
            const mu = hit.partKind === 'wheel' ? 0.85 : 0.65;
            contacts.push({
              a: src,
              b: dst,
              cx: hit.qx, cy: hit.qy, cz: hit.qz,
              nx: hit.nx, ny: hit.ny, nz: hit.nz, // Points from dst -> src!
              pen: hp.r - hit.dist,
              mu,
              isWheel: false,
              wheelSide: -1,
              onStruct: false,
              isRobotPair: true,
              jn: 0, jt1: 0, jt2: 0
            });
          }
        }
      };

      testOneWay(a, b);
      testOneWay(b, a);
    }

    // =========================================================================
    // Projected Gauss-Seidel (Sequential Impulse) 3D Contact Solver
    // =========================================================================
    static _prepareContact(c, dt) {
      const a = c.a;
      const b = c.b;
      const nx = c.nx, ny = c.ny, nz = c.nz;

      // Lever arm from A's CoM to contact point
      let rAx = c.cx - a.px, rAy = c.cy - a.py, rAz = c.cz - a.pz;
      if (c.isWheel && ny < 0.75) {
        // Real motorized wheel transmits stair-climbing hoist force through its wheel axle bearing,
        // lifting the rear up onto the step smoothly instead of catapulting the front nose into a backflip!
        const R = a._R;
        const sgn = c.wheelSide === 0 ? +1 : -1;
        const cwX = a.x + R[0] * (sgn * WHEEL_X) + R[1] * WHEEL_Y;
        const cwY = a.y + R[3] * (sgn * WHEEL_X) + R[4] * WHEEL_Y;
        const cwZ = a.z + R[6] * (sgn * WHEEL_X) + R[7] * WHEEL_Y;
        rAx = (cwX - a.px) * 0.78 + rAx * 0.22;
        rAy = (cwY - a.py) * 0.78 + rAy * 0.22;
        rAz = (cwZ - a.pz) * 0.78 + rAz * 0.22;
      }
      c.rAx = rAx; c.rAy = rAy; c.rAz = rAz;

      let rBx = 0, rBy = 0, rBz = 0;
      if (b) {
        rBx = c.cx - b.px; rBy = c.cy - b.py; rBz = c.cz - b.pz;
      }
      c.rBx = rBx; c.rBy = rBy; c.rBz = rBz;

      // Build orthonormal tangent basis (t1, t2) on the contact plane:
      // For drive wheels: exact 3D rim kinematics t1 = normalize(axle x normal)!
      // On flat floor -> +forward; on ramp -> up slope; on vertical stair edge -> straight UP & OVER!
      let t1x, t1y, t1z;
      if (c.isWheel) {
        const R = a._R;
        const axX = R[0], axY = R[3], axZ = R[6];
        // Cross(axle, normal) gives exact forward/upward tire climbing direction!
        t1x = axY * nz - axZ * ny;
        t1y = axZ * nx - axX * nz;
        t1z = axX * ny - axY * nx;
        const len = Math.hypot(t1x, t1y, t1z);
        if (len > 1e-4) {
          t1x /= len; t1y /= len; t1z /= len;
        } else {
          t1x = R[2]; t1y = R[5]; t1z = R[8];
        }
        const omegaW = c.wheelSide === 0 ? a.wheelOmegaL : a.wheelOmegaR;
        const isBraking = c.wheelSide === 0 ? a.brakeLeft : a.brakeRight;
        // Wheel spinning forward (+omegaW) drives robot along +t1 (forward on floor, UP on stair edges!)
        c.targetV1 = omegaW * a.wheelRadius;
        if (isBraking && Math.abs(omegaW) < 0.25) {
          c.mu1 = c.onStruct ? Math.max(0.85, c.mu * 0.75) : Math.min(0.45, c.mu * 0.50);
          c.mu2 = c.mu * a.params.lateralGripRatio * 0.75;
          c.maxDriveJ = (c.onStruct ? 0.65 : 0.28) * dt;
        } else {
          const surge = a._reversingSurge || 1.0;
          c.mu1 = c.mu * surge;
          c.mu2 = c.mu * a.params.lateralGripRatio;
          const baseDriveF = (c.onStruct && ny < 0.75) ? 1.75 : (c.onStruct ? 2.45 : 2.05 * surge);
          c.maxDriveJ = baseDriveF * (a.effectiveVoltage / 4.5) * dt;
        }
      } else {
        if (Math.abs(ny) < 0.9) {
          // Cross(n, worldY)
          t1x = -nz; t1y = 0; t1z = nx;
        } else {
          // Cross(n, worldX)
          t1x = 0; t1y = nz; t1z = -ny;
        }
        const len = Math.hypot(t1x, t1y, t1z) || 1;
        t1x /= len; t1y /= len; t1z /= len;
        c.targetV1 = 0;
        c.mu1 = c.mu;
        c.mu2 = c.mu;
        c.maxDriveJ = Infinity;
      }
      // t2 = n x t1
      const t2x = ny * t1z - nz * t1y;
      const t2y = nz * t1x - nx * t1z;
      const t2z = nx * t1y - ny * t1x;

      c.t1x = t1x; c.t1y = t1y; c.t1z = t1z;
      c.t2x = t2x; c.t2y = t2y; c.t2z = t2z;

      // Helper: compute inverse effective mass along unit axis (ux, uy, uz)
      const effMass = (ux, uy, uz) => {
        let invSum = a.invMass;
        // (rA x u)
        const cAx = rAy * uz - rAz * uy;
        const cAy = rAz * ux - rAx * uz;
        const cAz = rAx * uy - rAy * ux;
        const IA = a._invIWorld;
        const iAx = IA[0] * cAx + IA[1] * cAy + IA[2] * cAz;
        const iAy = IA[3] * cAx + IA[4] * cAy + IA[5] * cAz;
        const iAz = IA[6] * cAx + IA[7] * cAy + IA[8] * cAz;
        invSum += cAx * iAx + cAy * iAy + cAz * iAz;

        if (b) {
          invSum += b.invMass;
          const cBx = rBy * uz - rBz * uy;
          const cBy = rBz * ux - rBx * uz;
          const cBz = rBx * uy - rBy * ux;
          const IB = b._invIWorld;
          const iBx = IB[0] * cBx + IB[1] * cBy + IB[2] * cBz;
          const iBy = IB[3] * cBx + IB[4] * cBy + IB[5] * cBz;
          const iBz = IB[6] * cBx + IB[7] * cBy + IB[8] * cBz;
          invSum += cBx * iBx + cBy * iBy + cBz * iBz;
        }
        return invSum > 1e-10 ? 1 / invSum : 0;
      };

      c.kN = effMass(nx, ny, nz);
      c.kT1 = effMass(t1x, t1y, t1z);
      c.kT2 = effMass(t2x, t2y, t2z);

      // Initial closing velocity along normal (for restitution & audio impact SFX)
      let vAx = a.vx + (a.wy * rAz - a.wz * rAy);
      let vAy = a.vy + (a.wz * rAx - a.wx * rAz);
      let vAz = a.vz + (a.wx * rAy - a.wy * rAx);
      let vBx = 0, vBy = 0, vBz = 0;
      if (b) {
        vBx = b.vx + (b.wy * rBz - b.wz * rBy);
        vBy = b.vy + (b.wz * rBx - b.wx * rBz);
        vBz = b.vz + (b.wx * rBy - b.wy * rBx);
      }
      const vn0 = (vAx - vBx) * nx + (vAy - vBy) * ny + (vAz - vBz) * nz;

      // Record impact speed for WebAudio SFX
      if (vn0 < -0.08) {
        const imp = -vn0;
        if (!c.isRobotPair && ny > 0.7 && !a._prevGrounded) {
          a.lastLandImpact = Math.max(a.lastLandImpact || 0, imp);
        } else if (c.isRobotPair || Math.abs(ny) < 0.65) {
          a.lastImpactSpeed = Math.max(a.lastImpactSpeed || 0, imp);
          if (b) b.lastImpactSpeed = Math.max(b.lastImpactSpeed || 0, imp);
        }
      }

      // Low realistic ABS restitution only above threshold (0 at rest -> zero micro-bounce jitter!)
      const e = vn0 < -0.25 ? (c.isRobotPair ? 0.05 : 0.14) : 0.0;
      c.restitutionBias = -e * vn0;
    }

    static _applyImpulse(c, jx, jy, jz) {
      const a = c.a;
      a.vx += jx * a.invMass;
      a.vy += jy * a.invMass;
      a.vz += jz * a.invMass;
      const tAx = c.rAy * jz - c.rAz * jy;
      const tAy = c.rAz * jx - c.rAx * jz;
      const tAz = c.rAx * jy - c.rAy * jx;
      const IA = a._invIWorld;
      a.wx += IA[0] * tAx + IA[1] * tAy + IA[2] * tAz;
      a.wy += IA[3] * tAx + IA[4] * tAy + IA[5] * tAz;
      a.wz += IA[6] * tAx + IA[7] * tAy + IA[8] * tAz;

      const b = c.b;
      if (b) {
        b.vx -= jx * b.invMass;
        b.vy -= jy * b.invMass;
        b.vz -= jz * b.invMass;
        const tBx = c.rBy * jz - c.rBz * jy;
        const tBy = c.rBz * jx - c.rBx * jz;
        const tBz = c.rBx * jy - c.rBy * jx;
        const IB = b._invIWorld;
        b.wx -= IB[0] * tBx + IB[1] * tBy + IB[2] * tBz;
        b.wy -= IB[3] * tBx + IB[4] * tBy + IB[5] * tBz;
        b.wz -= IB[6] * tBx + IB[7] * tBy + IB[8] * tBz;
      }
    }

    static _solveContactVelocity(c) {
      const a = c.a;
      const b = c.b;

      const relVel = () => {
        let rx = a.vx + (a.wy * c.rAz - a.wz * c.rAy);
        let ry = a.vy + (a.wz * c.rAx - a.wx * c.rAz);
        let rz = a.vz + (a.wx * c.rAy - a.wy * c.rAx);
        if (b) {
          rx -= b.vx + (b.wy * c.rBz - b.wz * c.rBy);
          ry -= b.vy + (b.wz * c.rBx - b.wx * c.rBz);
          rz -= b.vz + (b.wx * c.rBy - b.wy * c.rBx);
        }
        return [rx, ry, rz];
      };

      // 1. Normal constraint (non-penetration, accumulated jn >= 0)
      let rv = relVel();
      const vn = rv[0] * c.nx + rv[1] * c.ny + rv[2] * c.nz;
      let dJn = (c.restitutionBias - vn) * c.kN;
      const oldJn = c.jn;
      c.jn = Math.max(0, oldJn + dJn);
      dJn = c.jn - oldJn;
      if (dJn !== 0) {
        MaqueenPhysics._applyImpulse(c, dJn * c.nx, dJn * c.ny, dJn * c.nz);
      }

      // 2. Tangential friction / Wheel motor drive constraints (clamped strictly by Coulomb cone!)
      if (c.jn > 0) {
        rv = relVel();
        const vt1 = rv[0] * c.t1x + rv[1] * c.t1y + rv[2] * c.t1z;
        const vt2 = rv[0] * c.t2x + rv[1] * c.t2y + rv[2] * c.t2z;

        const maxJ1 = Math.min(c.mu1 * c.jn, c.maxDriveJ);
        const maxJ2 = c.mu2 * c.jn;

        let newJt1 = c.jt1 + (c.targetV1 - vt1) * c.kT1;
        let newJt2 = c.jt2 + (0 - vt2) * c.kT2;

        if (c.isWheel) {
          // Independent longitudinal drive + combined friction ellipse laterally
          newJt1 = clamp(newJt1, -maxJ1, maxJ1);
          const util = maxJ1 > 1e-7 ? Math.abs(newJt1) / maxJ1 : 0;
          const latEll = maxJ2 * Math.sqrt(Math.max(0.25, 1 - 0.72 * util * util));
          newJt2 = clamp(newJt2, -latEll, latEll);
        } else {
          // Circular Coulomb friction cone sqrt(jt1^2 + jt2^2) <= mu * jn
          const mag = Math.hypot(newJt1, newJt2);
          if (mag > maxJ1 && mag > 1e-10) {
            const sc = maxJ1 / mag;
            newJt1 *= sc;
            newJt2 *= sc;
          }
        }

        const dJ1 = newJt1 - c.jt1;
        const dJ2 = newJt2 - c.jt2;
        c.jt1 = newJt1;
        c.jt2 = newJt2;

        if (dJ1 !== 0 || dJ2 !== 0) {
          MaqueenPhysics._applyImpulse(
            c,
            dJ1 * c.t1x + dJ2 * c.t2x,
            dJ1 * c.t1y + dJ2 * c.t2y,
            dJ1 * c.t1z + dJ2 * c.t2z
          );
        }
      }
    }

    static _solveContactPosition(c) {
      const excess = c.pen - POS_SLOP;
      if (excess <= 0) return;
      const a = c.a;
      const b = c.b;
      const corr = Math.min(0.006, excess * POS_PERCENT);
      const invSum = a.invMass + (b ? b.invMass : 0);
      if (invSum <= 0) return;
      const shareA = a.invMass / invSum;
      a.px += c.nx * corr * shareA;
      a.py += c.ny * corr * shareA;
      a.pz += c.nz * corr * shareA;
      if (b) {
        const shareB = b.invMass / invSum;
        b.px -= c.nx * corr * shareB;
        b.py -= c.ny * corr * shareB;
        b.pz -= c.nz * corr * shareB;
      }
    }

    // =========================================================================
    // Sensors: Line-Tracking IR (P13 / P14) + Ultrasonic HC-SR04 Multi-Ray Cone
    // =========================================================================
    updateSensors(trackSampler, obstacles, otherRobots = null) {
      // 1. Line-tracking IR sensors (5-point kernel; reads obstacle's OWN drawn surface when on a bridge/platform!)
      if (trackSampler) {
        const pos = this.getIRSensorWorldPositions();
        const r = this.params.irSpotRadius;
        const activeObs = this.currentStructure || null;
        const samplePoint = (wx, wz) => {
          if (activeObs && typeof trackSampler.sampleObstacleLuminance === 'function') {
            const obsLum = trackSampler.sampleObstacleLuminance(activeObs, wx, wz);
            if (obsLum !== null) return obsLum;
          }
          return trackSampler.sampleLuminance(wx, wz);
        };
        const sampleSpot = (wx, wz) => {
          const l0 = samplePoint(wx, wz);
          const l1 = samplePoint(wx + r, wz);
          const l2 = samplePoint(wx - r, wz);
          const l3 = samplePoint(wx, wz + r);
          const l4 = samplePoint(wx, wz - r);
          return (l0 * 2 + l1 + l2 + l3 + l4) / 6;
        };
        this.irLeftLum = sampleSpot(pos.left.x, pos.left.z);
        this.irRightLum = sampleSpot(pos.right.x, pos.right.z);
        // Official Maqueen V4 polarity: 0 = black line, 1 = white/grey background
        this.irLeft = this.irLeft === 0 ? (this.irLeftLum > 0.44 ? 1 : 0) : (this.irLeftLum < 0.34 ? 0 : 1);
        this.irRight = this.irRight === 0 ? (this.irRightLum > 0.44 ? 1 : 0) : (this.irRightLum < 0.34 ? 0 : 1);
      }

      // 2. Ultrasonic HC-SR04 multi-ray cone cast (opening ±15 deg, range 2..400 cm)
      const origin = this.getWorldPointFromLocal(0, this.params.ultrasonicOffset);
      const maxDist = 4.0;
      let bestDist = maxDist;
      let bestHit = null;
      const sensorY = (this.y || 0) + 0.036;

      const rays = [-14, -9, -4.5, 0, 4.5, 9, 14];
      for (let i = 0; i < rays.length; i++) {
        const ang = this.theta + (rays[i] * Math.PI) / 180;
        const dx = Math.sin(ang);
        const dz = Math.cos(ang);

        const wallDist = this.raycastArenaWalls(origin.x, origin.z, dx, dz);
        if (wallDist < bestDist) {
          bestDist = wallDist;
          bestHit = { x: origin.x + dx * wallDist, z: origin.z + dz * wallDist };
        }

        if (obstacles && obstacles.length) {
          for (let j = 0; j < obstacles.length; j++) {
            const obs = obstacles[j];
            if (obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'bridge') continue;
            const obsBaseY = obs.y || 0;
            const obsTopY = obsBaseY + (obs.h || 0.10);
            if (obsBaseY > sensorY + 0.018 || obsTopY < sensorY - 0.024) continue;
            const d = this.raycastObstacle(origin.x, origin.z, dx, dz, obs);
            if (d !== null && d < bestDist) {
              bestDist = d;
              bestHit = { x: origin.x + dx * d, z: origin.z + dz * d };
            }
          }
        }

        if (otherRobots && otherRobots.length) {
          for (let j = 0; j < otherRobots.length; j++) {
            const rob = otherRobots[j];
            if (!rob || rob === this) continue;
            if (Math.abs((rob.y || 0) - (this.y || 0)) > 0.075) continue;
            const d = this.raycastObstacle(origin.x, origin.z, dx, dz, {
              type: 'cylinder', x: rob.x, z: rob.z, radius: 0.048
            });
            if (d !== null && d < bestDist) {
              bestDist = d;
              bestHit = { x: origin.x + dx * d, z: origin.z + dz * d };
            }
          }
        }
      }

      if (bestDist >= maxDist - 0.001) {
        this.ultrasonicCm = 500;
        this.ultrasonicHitPoint = null;
      } else {
        this.ultrasonicCm = Math.max(2, Math.round(bestDist * 100));
        this.ultrasonicHitPoint = bestHit;
      }
    }

    raycastArenaWalls(ox, oz, dx, dz) {
      const lim = this.params.arenaHalfSize + 0.02;
      let tMin = 999;
      if (Math.abs(dx) > 1e-6) {
        const t1 = (lim - ox) / dx;
        const t2 = (-lim - ox) / dx;
        if (t1 > 0.005 && t1 < tMin) tMin = t1;
        if (t2 > 0.005 && t2 < tMin) tMin = t2;
      }
      if (Math.abs(dz) > 1e-6) {
        const t3 = (lim - oz) / dz;
        const t4 = (-lim - oz) / dz;
        if (t3 > 0.005 && t3 < tMin) tMin = t3;
        if (t4 > 0.005 && t4 < tMin) tMin = t4;
      }
      return tMin;
    }

    raycastObstacle(ox, oz, dx, dz, obs) {
      if (obs.type === 'cylinder' || obs.type === 'cone') {
        const r = obs.radius || (obs.w * 0.5);
        const fx = ox - obs.x;
        const fz = oz - obs.z;
        const b = 2 * (fx * dx + fz * dz);
        const c = fx * fx + fz * fz - r * r;
        const disc = b * b - 4 * c;
        if (disc < 0) return null;
        const sqrtD = Math.sqrt(disc);
        const t1 = (-b - sqrtD) * 0.5;
        const t2 = (-b + sqrtD) * 0.5;
        if (t2 <= 0.002) return null;
        return Math.max(0.02, t1);
      }
      const rot = obs.rot || 0;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const relX = ox - obs.x;
      const relZ = oz - obs.z;
      const lox = relX * cosR - relZ * sinR;
      const loz = relX * sinR + relZ * cosR;
      const ldx = dx * cosR - dz * sinR;
      const ldz = dx * sinR + dz * cosR;

      const hx = (obs.w || 0.08) * 0.5;
      const hz = (obs.d || 0.08) * 0.5;

      let tmin = -Infinity;
      let tmax = Infinity;
      if (Math.abs(ldx) > 1e-8) {
        let tx1 = (-hx - lox) / ldx;
        let tx2 = (hx - lox) / ldx;
        if (tx1 > tx2) { const tmp = tx1; tx1 = tx2; tx2 = tmp; }
        tmin = Math.max(tmin, tx1);
        tmax = Math.min(tmax, tx2);
      } else if (lox < -hx || lox > hx) {
        return null;
      }

      if (Math.abs(ldz) > 1e-8) {
        let tz1 = (-hz - loz) / ldz;
        let tz2 = (hz - loz) / ldz;
        if (tz1 > tz2) { const tmp = tz1; tz1 = tz2; tz2 = tmp; }
        tmin = Math.max(tmin, tz1);
        tmax = Math.min(tmax, tz2);
      } else if (loz < -hz || loz > hz) {
        return null;
      }

      if (tmax >= Math.max(0.005, tmin)) {
        return tmin > 0.005 ? tmin : 0.02;
      }
      return null;
    }
  }

  global.MaqueenPhysics = MaqueenPhysics;
})(window);
