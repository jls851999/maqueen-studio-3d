/**
 * High-Precision 240Hz Fixed-Timestep Rigid-Body Physics Engine
 * Calibrated to DFRobot Maqueen Lite V4.2 (ROB0148-EN) + BBC micro:bit V2 + 3x AAA + HC-SR04
 *
 * Units: SI (meters, seconds, kilograms, radians)
 * World Coordinate Convention (matches Three.js XZ ground plane):
 *   +X = Right, +Z = Down (South), -Z = Forward at theta = 0?
 *   Wait: Let's use clean standard robotics frame mapped to Three.js:
 *     Robot position (x, z) on ground Y=0.
 *     Heading theta = 0 points along +X? Better:
 *     Forward unit vector: fx = Math.sin(theta), fz = Math.cos(theta)
 *     Right unit vector:   rx = -Math.cos(theta), rz = Math.sin(theta)
 *     Wait: let's verify right-handed Y-up (Three.js rotation.y = theta):
 *       In Three.js, local +Z rotated by rotation.y = theta gives world (sin(theta), 0, cos(theta)).
 *       Local +X rotated by rotation.y = theta gives world (cos(theta), 0, -sin(theta)).
 *       When turning LEFT (counter-clockwise looking from +Y down): theta INCREASES (+omega).
 *       Let's verify: if forward is local +Z = (0,0,1), and local +X is LEFT = (1,0,0),
 *       then rotating +Z by +90 deg around +Y maps (0,0,1) -> (1,0,0) = LEFT!
 *       Let's verify cross product: +X × +Y = +Z -> (Left × Up = Forward)?
 *       Wait: Right-hand rule: X=(1,0,0), Y=(0,1,0), Z=(0,0,1): X × Y = Z.
 *       If Forward = +Z and Up = +Y, then +X is robot's LEFT side!
 *       So Left wheel is at local x = +L/2, Right wheel is at local x = -L/2!
 *       Let's check torque for differential drive:
 *         If Right wheel pushes forward more than Left wheel (F_R > F_L), robot turns LEFT (+theta, +omega)!
 *         Torque tau = (F_R - F_L) * (L / 2).
 *         Positive tau -> positive alpha -> positive omega -> theta increases -> turns LEFT!
 *       Double check: at theta=0, Forward=(0,0,1), Left=(1,0,0), Right=(-1,0,0).
 *       At theta=+pi/2, Forward=(1,0,0) which WAS Left!
 *       100% mathematically consistent with Three.js rotation.y = theta!
 */
(function (global) {
  'use strict';

  const FIXED_DT = 1 / 240; // 240 Hz fixed timestep for rock-solid small-mass stability

  class MaqueenPhysics {
    constructor(options = {}) {
      // Calibrated Hardware Specs (DFRobot Maqueen Lite V4.2)
      this.params = {
        mass: 0.1275,           // kg (75.55g chassis + 9g micro:bit + 34.5g 3xAAA + 8.5g HC-SR04)
        wheelDiameter: 0.042,   // 42 mm ABS + thin silicone tire
        trackWidth: 0.074,      // 74 mm center-to-center between drive wheels
        chassisLength: 0.085,   // 85 mm
        chassisWidth: 0.081,    // 81 mm
        cogHeight: 0.028,       // 28 mm CoM height (micro:bit + 3xAAA on top)
        wheelbase: 0.052,       // 52 mm drive axle to front steel ball caster
        irForwardOffset: 0.026, // 26 mm ahead of drive axle
        irHalfSpacing: 0.00725, // 14.5 mm center-to-center spacing
        irSpotRadius: 0.00175,  // 3.5 mm optical spot diameter
        ultrasonicOffset: 0.041,// 41 mm ahead of drive axle
        batteryVoltage: 4.5,    // V (3.5V - 5.0V)
        pwmDeadzone: 24,        // PWM below 24 stalls due to N20 static friction
        motorTau: 0.075,        // s (rotor + 1:150 gearbox response time)
        motorAsymmetry: 0.028,  // +2.8% realistic M1/M2 manufacturing spread
        grip: 0.85,             // High-grip silicone tire traction (firm on floor & rough bridges)
        lateralGripRatio: 0.68, // Crisp cornering with realistic drift at high speed
        rollingDrag: 0.032,     // Caster wheel + gearbox rolling resistance
        arenaHalfSize: 0.98     // 2.0m x 2.0m arena (with 2cm margin)
      };
      Object.assign(this.params, options);

      // Derived inertia
      this.recomputeDerived();

      // Dynamic state
      this.reset(0, 0, Math.PI / 2);
    }

    recomputeDerived() {
      const p = this.params;
      this.wheelRadius = p.wheelDiameter * 0.5;
      // Rotational inertia around vertical axis passing through axle midpoint
      // Higher effective Iz due to front-rear weight distribution (battery pack + micro:bit + HC-SR04)
      this.Iz = (1 / 12) * p.mass * (p.chassisLength ** 2 + p.chassisWidth ** 2) * 1.48;
    }

    setParam(key, value) {
      if (key in this.params) {
        this.params[key] = value;
        this.recomputeDerived();
      }
    }

    reset(x = 0, z = 0, theta = Math.PI / 2) {
      this.x = x;
      this.z = z;
      this.theta = theta;

      // World linear velocities (m/s)
      this.vx = 0;
      this.vz = 0;
      // Angular velocity around +Y (rad/s, + = CCW / Left turn)
      this.omega = 0;

      // Body-frame velocities for telemetry
      this.vForward = 0;
      this.vLateral = 0;

      // Commanded PWM (-255..+255; + = CW/Forward, - = CCW/Backward)
      this.cmdLeft = 0;
      this.cmdRight = 0;
      this.brakeLeft = true;
      this.brakeRight = true;

      // Internal motor angular velocities (rad/s) & N20 gearbox backlash state (rad)
      this.wheelOmegaL = 0;
      this.wheelOmegaR = 0;
      this.backlashL = 0; // -0.035 .. +0.035 rad (~2 deg 1:150 gearbox play)
      this.backlashR = 0;
      // Visual wheel angles (rad)
      this.wheelAngleL = 0;
      this.wheelAngleR = 0;

      // 3D vertical gravity & flip state
      this.y = 0;
      this.vy = 0;
      this.grounded = true;
      this.flipped = false;
      this.groundNormal = { x: 0, y: 1, z: 0 };

      // Dynamic battery sag & chassis weight transfer / suspension tilt / wheelie
      this.effectiveVoltage = this.params.batteryVoltage;
      this.lastAFwd = 0;
      this.lastALat = 0;
      this.pitch = 0;
      this.roll = 0;
      this.pitchVel = 0;
      this.rollVel = 0;
      this.simTime = 0;

      // Sensor readings
      this.irLeft = 1;  // 0 = black line, 1 = white surface (verified maqueen.ts)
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

      this.accumulator = 0;
      this.colliding = false;
      this.slipMagnitude = 0;
    }

    /**
     * Apply a real-time combat push / climb-over impulse (e.g. from a LAN opponent pushing us).
     * Capped to realistic Maqueen pushing speed (~0.24 m/s max) so robots are NEVER catapulted!
     */
    applyExternalImpulse(ix, iy, iz, dPitchVel, dRollVel, dx = 0, dz = 0) {
      const lim = this.params.arenaHalfSize - 0.044;
      if (dx) this.x = Math.max(-lim, Math.min(lim, this.x + Math.max(-0.012, Math.min(0.012, dx))));
      if (dz) this.z = Math.max(-lim, Math.min(lim, this.z + Math.max(-0.012, Math.min(0.012, dz))));
      this.vx += ix || 0;
      this.vz += iz || 0;
      // Cap horizontal pushed speed to realistic Maqueen speed (cannot launch like a projectile!)
      const hSpeed = Math.hypot(this.vx, this.vz);
      const maxPushSpeed = 0.24;
      if (hSpeed > maxPushSpeed) {
        const s = maxPushSpeed / hSpeed;
        this.vx *= s;
        this.vz *= s;
      }
      if (iy > 0.05) {
        this.vy = Math.min(0.65, this.vy + iy);
        this.grounded = false;
      }
      this.pitchVel += dPitchVel || 0;
      this.rollVel += dRollVel || 0;
      this.colliding = true;
    }

    /**
     * Step passive rigid-body physics (motors OFF, real gravity + tire/gearbox friction + collisions)
     * so a stopped/non-running robot can still be pushed smoothly by another robot!
     */
    stepPassive(frameDt, trackSampler, obstacles, otherRobots = null) {
      this.cmdLeft = 0;
      this.cmdRight = 0;
      this.brakeLeft = true;
      this.brakeRight = true;
      this.step(frameDt, trackSampler, obstacles, otherRobots);
    }

    /**
     * Sample the 3D drivable surface height & normal at world (x, z) across all ramps, prisms, bridges & platforms.
     * Supports elevated objects (`obs.y`) and driving underneath floating platforms!
     */
    sampleSurfaceHeight(x, z, obstacles, currentY = null) {
      let bestH = 0;
      let bestNx = 0, bestNy = 1, bestNz = 0;
      let onStructure = false;
      let bestObs = null;
      if (!obstacles || !obstacles.length) {
        return { height: 0, nx: 0, ny: 1, nz: 0, onStructure: false, obstacle: null };
      }
      const refY = currentY !== null ? currentY : (this.y || 0);

      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (obs.type !== 'ramp' && obs.type !== 'prism' && obs.type !== 'bridge' && obs.type !== 'platform') continue;
        const rot = obs.rot || 0;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const relX = x - obs.x;
        const relZ = z - obs.z;
        // Exact inverse of Three.js rotation.y = rot:
        // World (relX, relZ) = (lx*cos + lz*sin, -lx*sin + lz*cos)
        const lx = relX * cosR - relZ * sinR;
        const lz = relX * sinR + relZ * cosR;

        const hx = (obs.w || 0.24) * 0.5;
        const hz = (obs.d || 0.30) * 0.5;
        const h = obs.h || 0.05;
        const baseY = obs.y || 0;
        if (Math.abs(lx) > hx + 0.028 || Math.abs(lz) > hz + 0.028) continue;

        const clampedZ = Math.max(-hz, Math.min(hz, lz));
        let surfH = 0;
        let lnx = 0, lny = 1, lnz = 0;

        if (obs.type === 'platform') {
          // Flat elevated 3D platform: top surface at baseY + h
          surfH = baseY + h;
          lny = 1; lnz = 0;
        } else if (obs.type === 'bridge') {
          // 3D Bridge: gentle entry ramp (-hz..-hz*0.36), flat deck (-hz*0.36..+hz*0.36), exit ramp (+hz*0.36..+hz)
          const deckHalf = hz * 0.36;
          const rampLen = hz - deckHalf;
          if (Math.abs(clampedZ) <= deckHalf) {
            surfH = baseY + h;
            lny = 1; lnz = 0;
          } else if (clampedZ < -deckHalf) {
            const u = Math.max(0, (clampedZ + hz) / rampLen);
            surfH = baseY + u * h;
            const slope = h / rampLen;
            const invLen = 1 / Math.hypot(1, slope);
            lny = invLen; lnz = -slope * invLen;
          } else {
            const u = Math.max(0, (hz - clampedZ) / rampLen);
            surfH = baseY + u * h;
            const slope = h / rampLen;
            const invLen = 1 / Math.hypot(1, slope);
            lny = invLen; lnz = slope * invLen;
          }
        } else if (obs.type === 'ramp') {
          const u = (clampedZ + hz) / (2 * hz);
          surfH = baseY + u * h;
          const slope = h / (2 * hz);
          const invLen = 1 / Math.hypot(1, slope);
          lny = invLen;
          lnz = -slope * invLen;
        } else {
          // Symmetric triangular prism
          const u = 1 - Math.abs(clampedZ) / hz;
          surfH = baseY + Math.max(0, u * h);
          const slope = h / hz;
          const invLen = 1 / Math.hypot(1, slope);
          lny = invLen;
          lnz = (clampedZ <= 0 ? -slope : slope) * invLen;
        }

        // Only stand on surfaces reachable from our current height (allows driving UNDERNEATH floating platforms!)
        if (surfH > bestH && surfH <= refY + 0.048) {
          bestH = surfH;
          onStructure = true;
          bestObs = obs;
          // Exact Three.js rotation.y = rot local -> world normal transform
          bestNx = lnx * cosR + lnz * sinR;
          bestNy = lny;
          bestNz = -lnx * sinR + lnz * cosR;
        }
      }
      return { height: bestH, nx: bestNx, ny: bestNy, nz: bestNz, onStructure, obstacle: bestObs };
    }

    /**
     * Set motor command matching maqueen.motorRun(index, dir, speed)
     * dir: 0 = CW (Forward), 1 = CCW (Backward)
     * speed: 0..255
     */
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

    /**
     * Non-linear PWM -> target wheel angular speed (rad/s) for N20 1:150 motor
     */
    pwmToTargetWheelOmega(signedPwm, asymFactor) {
      const p = this.params;
      const absPwm = Math.abs(signedPwm);
      if (absPwm < p.pwmDeadzone) return 0;

      // Normalized effective drive above static friction deadzone
      const u = (absPwm - p.pwmDeadzone) / (255 - p.pwmDeadzone);
      // Slight concave curve typical of small brushed DC motors under PWM
      const eff = Math.pow(u, 0.82);

      // Rated loaded speed ~122 RPM at 4.5V (~26.8 cm/s with 42mm wheel)
      const vEff = this.effectiveVoltage || p.batteryVoltage;
      const voltageScale = Math.max(0.2, (vEff - 0.6) / (4.5 - 0.6));
      const maxRpmLoaded = 122 * voltageScale * asymFactor;
      const maxOmega = (maxRpmLoaded * 2 * Math.PI) / 60;
      return Math.sign(signedPwm) * eff * maxOmega;
    }

    getWorldPointFromLocal(lx, lz) {
      const s = Math.sin(this.theta);
      const c = Math.cos(this.theta);
      // Local +Z -> (s, c), Local +X (left) -> (c, -s)
      return {
        x: this.x + lx * c + lz * s,
        z: this.z - lx * s + lz * c
      };
    }

    getIRSensorWorldPositions() {
      const p = this.params;
      return {
        left: this.getWorldPointFromLocal(+p.irHalfSpacing, p.irForwardOffset),
        right: this.getWorldPointFromLocal(-p.irHalfSpacing, p.irForwardOffset)
      };
    }

    updateSensors(trackSampler, obstacles, otherRobots = null) {
      // 1. Line-tracking IR sensors (5-point kernel across 3.5mm spot; reads obstacle's OWN drawn surface when on a bridge/platform!)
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
      const maxDist = 4.0; // meters
      let bestDist = maxDist;
      let bestHit = null;

      const rays = [-14, -9, -4.5, 0, 4.5, 9, 14]; // degrees across HC-SR04 30 deg beam
      for (let i = 0; i < rays.length; i++) {
        const ang = this.theta + (rays[i] * Math.PI) / 180;
        const dx = Math.sin(ang);
        const dz = Math.cos(ang);

        // Check arena border walls
        const wallDist = this.raycastArenaWalls(origin.x, origin.z, dx, dz);
        if (wallDist < bestDist) {
          bestDist = wallDist;
          bestHit = { x: origin.x + dx * wallDist, z: origin.z + dz * wallDist };
        }

        // Check 3D obstacles (skip drivable floor ramps/bridges/prisms and obstacles above/below beam height)
        const sensorY = (this.y || 0) + 0.036;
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

        // Check other robots in the arena (local + LAN sumo / combat ultrasonic detection!)
        if (otherRobots && otherRobots.length) {
          for (let j = 0; j < otherRobots.length; j++) {
            const rob = otherRobots[j];
            if (!rob || rob === this) continue;
            // Only detect robots at roughly the same elevation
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
        // HC-SR04 physical min distance ~2 cm
        const cm = Math.max(2, Math.round(bestDist * 100));
        this.ultrasonicCm = cm;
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
      // Oriented bounding box in XZ (exact inverse of Three.js rotation.y = rot)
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

    /**
     * Advance simulation by real frame dt using fixed 240Hz substeps.
     */
    step(frameDt, trackSampler, obstacles, otherRobots = null) {
      const clampedDt = Math.min(frameDt, 0.05); // Prevent spiral of death on tab switch
      this.accumulator += clampedDt;

      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 16) {
        this.stepFixed(FIXED_DT, obstacles);
        this.accumulator -= FIXED_DT;
        steps++;
      }

      this.updateSensors(trackSampler, obstacles, otherRobots);
    }

    stepFixed(dt, obstacles) {
      const p = this.params;
      const g = 9.81;
      this.simTime += dt;

      // 0. Dynamic 3xAAA battery voltage sag under heavy motor current / reversal load
      const loadRatio = (Math.abs(this.cmdLeft) + Math.abs(this.cmdRight)) / 510;
      const targetVolt = Math.max(3.2, p.batteryVoltage - 0.34 * loadRatio * loadRatio);
      this.effectiveVoltage += (targetVolt - this.effectiveVoltage) * (1 - Math.exp(-dt / 0.04));

      // 1. Target motor angular speeds with realistic left/right asymmetry
      const asymL = 1 - p.motorAsymmetry * 0.5;
      const asymR = 1 + p.motorAsymmetry * 0.5;
      const targetOmegaL = this.pwmToTargetWheelOmega(this.cmdLeft, asymL);
      const targetOmegaR = this.pwmToTargetWheelOmega(this.cmdRight, asymR);

      // First-order motor+gearbox dynamics (faster decay when braking due to 1:150 gearbox drag)
      const tauL = this.brakeLeft ? p.motorTau * 0.72 : p.motorTau;
      const tauR = this.brakeRight ? p.motorTau * 0.72 : p.motorTau;
      const alphaL = 1 - Math.exp(-dt / tauL);
      const alphaR = 1 - Math.exp(-dt / tauR);

      this.wheelOmegaL += (targetOmegaL - this.wheelOmegaL) * alphaL;
      this.wheelOmegaR += (targetOmegaR - this.wheelOmegaR) * alphaR;

      // N20 1:150 plastic/brass gearbox backlash (~2 deg dead-play when reversing direction)
      const MAX_BACKLASH = 0.035; // rad
      this.backlashL = Math.max(-MAX_BACKLASH, Math.min(MAX_BACKLASH, this.backlashL + this.wheelOmegaL * dt));
      this.backlashR = Math.max(-MAX_BACKLASH, Math.min(MAX_BACKLASH, this.backlashR + this.wheelOmegaR * dt));
      const engagedL = (this.wheelOmegaL > 0 && this.backlashL >= MAX_BACKLASH * 0.92) ||
                       (this.wheelOmegaL < 0 && this.backlashL <= -MAX_BACKLASH * 0.92) ||
                       this.brakeLeft;
      const engagedR = (this.wheelOmegaR > 0 && this.backlashR >= MAX_BACKLASH * 0.92) ||
                       (this.wheelOmegaR < 0 && this.backlashR <= -MAX_BACKLASH * 0.92) ||
                       this.brakeRight;

      // 2. Transform world velocity into robot local frame
      // Forward = (sin(theta), cos(theta)), Left = (cos(theta), -sin(theta))
      const s = Math.sin(this.theta);
      const c = Math.cos(this.theta);
      const vFwd = this.vx * s + this.vz * c;
      const vLeft = this.vx * c - this.vz * s;

      // 3. Dynamic weight transfer (pitching onto front caster on braking, rolling in turns)
      const totalWeight = p.mass * g;
      const hCog = p.cogHeight || 0.028;
      const wheelbase = p.wheelbase || 0.052;
      // Longitudinal weight shift: braking (lastAFwd < 0) shifts load onto front ball caster, unloading drive wheels!
      const longTransfer = Math.max(-0.26, Math.min(0.18, (this.lastAFwd * hCog) / (g * wheelbase)));
      const rearAxleFraction = 0.65 + longTransfer; // nominal ~65% on drive wheels, ~35% on front caster
      // Lateral weight shift in corners: turning left (+omega, +vFwd -> aLat > 0) loads outer (right) wheel
      const aLatCentrip = this.omega * vFwd;
      const latTransferN = Math.max(
        -totalWeight * 0.22,
        Math.min(totalWeight * 0.22, (p.mass * aLatCentrip * hCog) / p.trackWidth)
      );
      const normalL = Math.max(0.08 * totalWeight, totalWeight * rearAxleFraction * 0.5 - latTransferN);
      const normalR = Math.max(0.08 * totalWeight, totalWeight * rearAxleFraction * 0.5 + latTransferN);

      // 4. Compute wheel contact patch slip velocities
      const halfTrack = p.trackWidth * 0.5;
      const vGroundL = vFwd - this.omega * halfTrack;
      const vGroundR = vFwd + this.omega * halfTrack;

      const vWheelL = engagedL ? this.wheelOmegaL * this.wheelRadius : vGroundL * 0.95;
      const vWheelR = engagedR ? this.wheelOmegaR * this.wheelRadius : vGroundR * 0.95;

      const slipL = vWheelL - vGroundL;
      const slipR = vWheelR - vGroundR;

      // Stribeck static -> kinetic friction drop (rough rubberized grip on 3D bridges/ramps/platforms!)
      const onStruct = !!this.onStructure;
      const stribeck = (absSlip) => onStruct
        ? 1.0
        : (0.76 + 0.24 * Math.exp(-Math.pow(absSlip / 0.065, 1.6)));
      const effectiveGrip = onStruct ? Math.max(1.6, p.grip * 2.4) : p.grip;
      const muL = effectiveGrip * stribeck(Math.abs(slipL));
      const muR = effectiveGrip * stribeck(Math.abs(slipR));

      // Motor stall torque limit (N20 1:150 high-torque gearbox at 4.5V)
      const maxMotorForce = (onStruct ? 2.45 : 1.95) * (this.effectiveVoltage / 4.5);
      const fCapL = Math.min(muL * normalL, maxMotorForce);
      const fCapR = Math.min(muR * normalR, maxMotorForce);

      const slipGain = onStruct ? 15.0 : 9.2; // Rough high-traction tires
      const fL = Math.max(-fCapL, Math.min(fCapL, slipL * slipGain));
      const fR = Math.max(-fCapR, Math.min(fCapR, slipR * slipGain));

      // Rolling resistance (caster wheel + tire hysteresis)
      const fRoll = -p.rollingDrag * totalWeight * Math.tanh(vFwd * 25);

      // Net longitudinal force in robot frame
      const fFwd = fL + fR + fRoll;

      // 5. Combined-slip friction ellipse for lateral tire grip!
      // When wheels are pushing/reversing hard (255 PWM turbo or violent pivot), lateral grip drops sharply -> real drift!
      const utilL = fCapL > 1e-4 ? Math.abs(fL) / fCapL : 0;
      const utilR = fCapR > 1e-4 ? Math.abs(fR) / fCapR : 0;
      const avgUtil = Math.min(0.92, 0.5 * (utilL + utilR));
      const latEllipseScale = Math.sqrt(Math.max(0.22, 1 - avgUtil * avgUtil));
      const latStribeck = stribeck(Math.abs(vLeft) * 1.4);

      const maxLatForce = effectiveGrip * p.lateralGripRatio * (normalL + normalR) * latEllipseScale * latStribeck;
      // Cornering stiffness
      const rawFLat = -vLeft * 22.0 * p.mass;
      const fLeft = Math.max(-maxLatForce, Math.min(maxLatForce, rawFLat));

      // 6. Subtle deterministic surface texture & front caster micro-perturbations (no laser-rail driving!)
      const speedAbs = Math.hypot(vFwd, vLeft);
      const floorRipple =
        Math.sin(this.x * 37.0 + this.z * 23.0) * 0.55 +
        Math.cos(this.x * 61.0 - this.z * 47.0) * 0.45;
      // Speed-scaled yaw perturbation from floor seams & front steel ball caster chatter
      const surfaceYawNoise = floorRipple * 0.0010 * Math.min(1.4, speedAbs / 0.14);
      const surfaceLatNoise = Math.sin(this.x * 29.0 - this.z * 53.0) * 0.012 * Math.min(1.3, speedAbs / 0.16);

      // 6b. 3D Terrain surface & gravity coupling (ramps, prisms, bridges, airborne, flipped)
      // When flipped upside-down, wheels spin in the air -> ZERO traction (cannot drive or steer!)
      const tractionScale = (this.grounded && !this.flipped) ? 1.0 : 0.0;
      const gn = this.groundNormal;
      // 1:150 geared N20 drive wheels lock tightly onto rough bridges/ramps without sliding down
      const slopeGScale = onStruct ? 0.16 : 1.0;
      const slopeAccelWorldX = this.grounded ? g * gn.x * slopeGScale : 0;
      const slopeAccelWorldZ = this.grounded ? g * gn.z * slopeGScale : 0;
      const slopeAccelFwd = slopeAccelWorldX * s + slopeAccelWorldZ * c;
      const slopeAccelLeft = slopeAccelWorldX * c - slopeAccelWorldZ * s;

      // Yaw torque around vertical axis (+ = left turn)
      const torqueDrive = (fR - fL) * halfTrack * tractionScale;
      // Low passive caster yaw damping so rotational momentum causes realistic overshoot & fishtailing
      const torqueDamp = -this.omega * (this.grounded ? 0.00038 : 0.00012) - Math.tanh(this.omega * 8) * 0.00032 * tractionScale;
      // Oversteer kick when lateral sliding with front caster ahead of drive axle
      const casterAlignTorque = vLeft * Math.abs(vFwd) * 0.0095 * tractionScale;
      const netTorque = torqueDrive + torqueDamp + casterAlignTorque + surfaceYawNoise * tractionScale;

      // 7. Integrate accelerations in body frame (including centripetal + slope gravity!)
      const aFwd = (fFwd * tractionScale) / p.mass + slopeAccelFwd + this.omega * vLeft;
      const aLeft = ((fLeft + surfaceLatNoise) * tractionScale) / p.mass + slopeAccelLeft - this.omega * vFwd;
      const alphaYaw = netTorque / this.Iz;

      this.lastAFwd = aFwd;
      this.lastALat = aLatCentrip;

      // 7b. Real Pitch / Roll Dynamics: Wheelies, terrain slope tilt, airborne rotation, and flipping!
      const prevFlipped = this.flipped;
      if (Math.abs(this.roll) > 1.25 || Math.abs(this.pitch) > 1.25) {
        this.flipped = true;
      } else if (Math.abs(this.roll) < 0.95 && Math.abs(this.pitch) < 0.95) {
        this.flipped = false;
      }

      // Compute terrain slope angles in robot local frame
      const nFwd = gn.x * s + gn.z * c;
      const nLeft = gn.x * c - gn.z * s;
      // Climbing uphill -> normal tilts backward (nFwd < 0) -> nose pitches UP (negative pitch)
      const slopePitch = this.grounded ? Math.atan2(nFwd, Math.max(0.1, gn.y)) : 0;
      const slopeRoll = this.grounded ? Math.atan2(-nLeft, Math.max(0.1, gn.y)) : 0;

      if (this.flipped) {
        // Upside-down on roof: settles flat at ±PI and CANNOT drive or rock itself upright!
        const targetFlipRoll = Math.abs(this.roll) >= Math.abs(this.pitch)
          ? (this.roll >= 0 ? Math.PI : -Math.PI)
          : 0;
        const targetFlipPitch = Math.abs(this.pitch) > Math.abs(this.roll)
          ? (this.pitch >= 0 ? Math.PI : -Math.PI)
          : 0;
        this.pitchVel += ((targetFlipPitch - this.pitch) * 32 - this.pitchVel * 6.5) * dt;
        this.rollVel += ((targetFlipRoll - this.roll) * 32 - this.rollVel * 6.5) * dt;
      } else if (this.grounded) {
        // Real Maqueen wheelie & nose-dive: normal start lifts gently (~10 deg);
        // aggressive reverse->forward slam pops a big wheelie (~20+ deg) that can climb onto another robot!
        const wheeliePitch = Math.max(-0.48, Math.min(0.36, -aFwd * 0.085));
        const cornerRoll = Math.max(-0.28, Math.min(0.28, aLatCentrip * 0.09));
        const targetPitch = slopePitch + wheeliePitch;
        const targetRoll = slopeRoll + cornerRoll;
        const suspK = 88;
        const suspC = 11.5;
        this.pitchVel += ((targetPitch - this.pitch) * suspK - this.pitchVel * suspC) * dt;
        this.rollVel += ((targetRoll - this.roll) * suspK - this.rollVel * suspC) * dt;
      } else {
        // Airborne: gentle aerodynamic damping so flips and jumps look natural
        this.pitchVel *= Math.exp(-1.2 * dt);
        this.rollVel *= Math.exp(-1.2 * dt);
      }

      this.pitch += this.pitchVel * dt;
      this.roll += this.rollVel * dt;
      // Keep angles bounded in [-PI, PI]
      if (this.pitch > Math.PI) this.pitch -= 2 * Math.PI;
      if (this.pitch < -Math.PI) this.pitch += 2 * Math.PI;
      if (this.roll > Math.PI) this.roll -= 2 * Math.PI;
      if (this.roll < -Math.PI) this.roll += 2 * Math.PI;

      let finalVFwd = vFwd + aFwd * dt;
      let finalVLeft = vLeft + aLeft * dt;
      this.omega += alphaYaw * dt;

      if (this.flipped && this.grounded) {
        // High roof-on-floor friction so flipped robot stops dead and cannot move on its own
        const damp = Math.exp(-9.5 * dt);
        finalVFwd *= damp;
        finalVLeft *= damp;
        this.omega *= damp;
        if (Math.abs(finalVFwd) < 0.005) finalVFwd = 0;
        if (Math.abs(finalVLeft) < 0.005) finalVLeft = 0;
        if (Math.abs(this.omega) < 0.03) this.omega = 0;
      } else {
        // Clamp micro-jitter near zero when stopped on flat ground
        const stoppedCmd = Math.abs(this.cmdLeft) < p.pwmDeadzone && Math.abs(this.cmdRight) < p.pwmDeadzone;
        if (this.grounded && Math.abs(slopeAccelFwd) < 0.05 && stoppedCmd &&
            Math.abs(finalVFwd) < 0.003 && Math.abs(finalVLeft) < 0.003 && Math.abs(this.omega) < 0.02) {
          finalVFwd = 0;
          finalVLeft = 0;
          this.omega = 0;
        }
      }

      this.vForward = finalVFwd;
      this.vLateral = finalVLeft;
      this.slipMagnitude = Math.abs(finalVLeft);

      // Update heading & world velocity
      this.theta += this.omega * dt;
      if (this.theta > Math.PI) this.theta -= 2 * Math.PI;
      if (this.theta < -Math.PI) this.theta += 2 * Math.PI;

      const s2 = Math.sin(this.theta);
      const c2 = Math.cos(this.theta);
      this.vx = finalVFwd * s2 + finalVLeft * c2;
      this.vz = finalVFwd * c2 - finalVLeft * s2;

      const prevSurfH = this.sampleSurfaceHeight(this.x, this.z, obstacles).height;
      this.x += this.vx * dt;
      this.z += this.vz * dt;

      // 7c. Real Vertical Gravity & Ramp/Prism/Bridge Climbing
      const surf = this.sampleSurfaceHeight(this.x, this.z, obstacles);
      this.groundNormal = { x: surf.nx, y: surf.ny, z: surf.nz };
      this.onStructure = !!surf.onStructure;
      this.currentStructure = surf.obstacle || null;

      // When riding up a ramp, impart vertical velocity matching the climb so going fast over the crest launches!
      if (this.grounded && surf.height > prevSurfH + 1e-5) {
        const climbVy = (surf.height - prevSurfH) / dt;
        this.vy = Math.max(this.vy, Math.min(2.2, climbVy));
      }

      this.vy -= g * dt;
      this.y += this.vy * dt;

      // Slight CoM vertical lift during an aggressive wheelie (makes the nose-lift super tangible!)
      const wheelieLiftY = (!this.flipped && this.grounded && this.pitch < -0.06)
        ? Math.min(0.014, (-this.pitch - 0.06) * 0.032)
        : 0;
      const floorY = surf.height + wheelieLiftY;

      if (this.y <= floorY + 0.0012) {
        if (!this.grounded && this.vy < -0.35) {
          // Real bouncy landing from jump / flip!
          this.lastLandImpact = Math.max(this.lastLandImpact || 0, Math.abs(this.vy));
          this.vy = -this.vy * 0.22;
          this.y = floorY + 0.0015;
          this.pitchVel += (Math.random() - 0.5) * 0.8;
        } else {
          this.y = floorY;
          this.vy = 0;
          this.grounded = true;
        }
      } else {
        this.grounded = false;
      }

      if (prevFlipped !== this.flipped && this.flipped) {
        this.vy = Math.max(this.vy, 0.20);
        this.justFlipped = true;
      }

      // Visual wheel rotation
      this.wheelAngleL += this.wheelOmegaL * dt;
      this.wheelAngleR += this.wheelOmegaR * dt;

      // 8. Rigid-body collisions with arena bounds & 3D obstacles
      this.resolveCollisions(obstacles);
    }

    resolveCollisions(obstacles) {
      this.colliding = false;
      const robotRadius = 0.044; // ~44mm bounding radius of Maqueen chassis
      const lim = this.params.arenaHalfSize - robotRadius;

      if (this.x > lim) { this.x = lim; if (this.vx > 0) this.vx *= -0.15; this.colliding = true; }
      if (this.x < -lim) { this.x = -lim; if (this.vx < 0) this.vx *= -0.15; this.colliding = true; }
      if (this.z > lim) { this.z = lim; if (this.vz > 0) this.vz *= -0.15; this.colliding = true; }
      if (this.z < -lim) { this.z = -lim; if (this.vz < 0) this.vz *= -0.15; this.colliding = true; }

      if (!obstacles || !obstacles.length) return;

      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];

        // Skip solid obstacles floating clearly above the robot, or below a robot driving on an upper level
        const obsBaseY = obs.y || 0;
        const obsTopY = obsBaseY + (obs.h || 0.10);
        if (obsBaseY > (this.y || 0) + 0.068 || (this.y || 0) > obsTopY - 0.008) continue;

        // Floating platforms are drivable on top and underneath (no side wall blocking when below/above)
        if (obs.type === 'platform') continue;

        // 3D Bridges, Prisms, and Ramps: climbable from their sloped ends, SOLID on their vertical sides!
        if (obs.type === 'bridge' || obs.type === 'prism' || obs.type === 'ramp') {
          const rot = obs.rot || 0;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const relX = this.x - obs.x;
          const relZ = this.z - obs.z;
          const lx = relX * cosR - relZ * sinR;
          const lz = relX * sinR + relZ * cosR;
          const hx = (obs.w || 0.24) * 0.5;
          const hz = (obs.d || (obs.type === 'bridge' ? 0.68 : 0.36)) * 0.5;
          const h = obs.h || 0.055;

          // Compute exact ramp/bridge surface height at this local Z
          const cz = Math.max(-hz, Math.min(hz, lz));
          let surfAtZ = obsBaseY;
          if (obs.type === 'bridge') {
            const deckHalf = hz * 0.36;
            const rampLen = hz - deckHalf;
            if (Math.abs(cz) <= deckHalf) surfAtZ = obsBaseY + h;
            else if (cz < -deckHalf) surfAtZ = obsBaseY + Math.max(0, (cz + hz) / rampLen) * h;
            else surfAtZ = obsBaseY + Math.max(0, (hz - cz) / rampLen) * h;
          } else if (obs.type === 'ramp') {
            surfAtZ = obsBaseY + ((cz + hz) / (2 * hz)) * h;
          } else {
            surfAtZ = obsBaseY + Math.max(0, 1 - Math.abs(cz) / hz) * h;
          }

          // Block vertical sides when the structure surface at this Z is too high to step onto from the side!
          // (Exception: for tall bridges, allow driving UNDERNEATH the central arch if clearance >= 6.8cm)
          const archClearance = (obs.type === 'bridge' && Math.abs(lz) < hz * 0.34)
            ? (obsBaseY + h - Math.min(0.014, h * 0.35))
            : 0;
          if (archClearance > (this.y || 0) + 0.068) continue;

          if (surfAtZ > (this.y || 0) + 0.028) {
            // Side wall check along local X
            if (Math.abs(lz) < hz - 0.01 && Math.abs(lx) < hx + robotRadius && Math.abs(lx) > hx - 0.03) {
              const signX = lx >= 0 ? 1 : -1;
              const pen = (hx + robotRadius) - Math.abs(lx);
              const nx = signX * cosR;
              const nz = -signX * sinR;
              this.x += nx * pen;
              this.z += nz * pen;
              const vn = this.vx * nx + this.vz * nz;
              if (vn < 0) {
                this.lastImpactSpeed = Math.max(this.lastImpactSpeed || 0, -vn);
                this.vx -= 1.15 * vn * nx;
                this.vz -= 1.15 * vn * nz;
              }
              this.colliding = true;
            }
            // Back vertical wall check for 1-way ramp (+Z end)
            if (obs.type === 'ramp' && Math.abs(lx) < hx + robotRadius * 0.6 && lz > hz - 0.01 && lz < hz + robotRadius) {
              const pen = (hz + robotRadius) - lz;
              const nx = sinR;
              const nz = cosR;
              this.x += nx * pen;
              this.z += nz * pen;
              const vn = this.vx * nx + this.vz * nz;
              if (vn < 0) {
                this.lastImpactSpeed = Math.max(this.lastImpactSpeed || 0, -vn);
                this.vx -= 1.15 * vn * nx;
                this.vz -= 1.15 * vn * nz;
              }
              this.colliding = true;
            }
          }
          continue;
        }

        if (obs.type === 'cylinder' || obs.type === 'cone') {
          const r = (obs.radius || obs.w * 0.5) + robotRadius;
          const dx = this.x - obs.x;
          const dz = this.z - obs.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < r * r && distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const nz = dz / dist;
            const pen = r - dist;
            this.x += nx * pen;
            this.z += nz * pen;
            const vn = this.vx * nx + this.vz * nz;
            if (vn < 0) {
              this.vx -= 1.2 * vn * nx;
              this.vz -= 1.2 * vn * nz;
              this.omega *= 0.6;
            }
            this.colliding = true;
          }
        } else {
          // Circle vs Oriented Box in XZ (exact inverse of Three.js rotation.y = rot)
          const rot = obs.rot || 0;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const relX = this.x - obs.x;
          const relZ = this.z - obs.z;
          const lx = relX * cosR - relZ * sinR;
          const lz = relX * sinR + relZ * cosR;

          const hx = (obs.w || 0.08) * 0.5;
          const hz = (obs.d || 0.08) * 0.5;
          const cx = Math.max(-hx, Math.min(hx, lx));
          const cz = Math.max(-hz, Math.min(hz, lz));

          const dx = lx - cx;
          const dz = lz - cz;
          const distSq = dx * dx + dz * dz;

          if (distSq < robotRadius * robotRadius) {
            let lnx = 0, lnz = 0, pen = 0;
            if (distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              lnx = dx / dist;
              lnz = dz / dist;
              pen = robotRadius - dist;
            } else {
              const px = hx - Math.abs(lx);
              const pz = hz - Math.abs(lz);
              if (px < pz) {
                lnx = lx >= 0 ? 1 : -1;
                pen = px + robotRadius;
              } else {
                lnz = lz >= 0 ? 1 : -1;
                pen = pz + robotRadius;
              }
            }
            const nx = lnx * cosR + lnz * sinR;
            const nz = -lnx * sinR + lnz * cosR;

            this.x += nx * pen;
            this.z += nz * pen;
            const vn = this.vx * nx + this.vz * nz;
            if (vn < 0) {
              this.vx -= 1.2 * vn * nx;
              this.vz -= 1.2 * vn * nz;
              this.omega *= 0.6;
            }
            this.colliding = true;
          }
        }
      }
    }

    /**
     * Multi-part composite hitbox for DFRobot Maqueen Lite V4.2:
     * - Front nose + HC-SR04 housing
     * - Rear chassis body
     * - Left flat wheel cylinder (protruding past PCB at local +X = +37mm)
     * - Right flat wheel cylinder (protruding past PCB at local -X = -37mm)
     * Allows realistic wheel-to-wheel hooking, corner-catching, pushing, and flipping!
     */
    static getHitboxParts(rob) {
      const s = Math.sin(rob.theta || 0);
      const c = Math.cos(rob.theta || 0);
      const x = rob.x || 0;
      const z = rob.z || 0;
      const toW = (lx, lz) => ({
        x: x + lx * c + lz * s,
        z: z - lx * s + lz * c
      });
      // Two protruding flat wheel cylinders (front/rear edges of the 42mm wheels) + narrower chassis core
      const pFront = toW(0, 0.020);
      const pRear = toW(0, -0.015);
      const pWheelL = toW(+0.036, -0.002);
      const pWheelR = toW(-0.036, -0.002);
      return [
        { kind: 'chassis', x: pFront.x, z: pFront.z, r: 0.026 },
        { kind: 'chassis', x: pRear.x, z: pRear.z, r: 0.027 },
        { kind: 'wheelL', x: pWheelL.x, z: pWheelL.z, r: 0.015 },
        { kind: 'wheelR', x: pWheelR.x, z: pWheelR.z, r: 0.015 }
      ];
    }

    /**
     * Resolve rigid-body collisions between all robots using their 4-part composite hitbox
     * (chassis + 2 flat protruding wheel cylinders) with rough rubber-on-ABS friction & real lever-arm torque!
     */
    static resolveRobotCollisions(localRobots, remoteRobots = []) {
      const restitution = 0.03; // Inelastic ABS + silicone tires (no bouncy marbles)
      const muContact = 0.78;   // High rough friction so robots hook & grip each other!
      const lanHits = [];

      const driveForceAlong = (rob, nx, nz) => {
        if (!rob || rob.flipped) return 0;
        const avgCmd = ((rob.cmdLeft || 0) + (rob.cmdRight || 0)) * 0.5 / 255;
        if (Math.abs(avgCmd) < 0.06) return 0;
        const fx = Math.sin(rob.theta || 0);
        const fz = Math.cos(rob.theta || 0);
        return avgCmd * (fx * nx + fz * nz);
      };

      const isNoseLifted = (rob, otherY) => {
        return ((rob.pitch || 0) < -0.22) || ((rob.y || 0) > (otherY || 0) + 0.012);
      };

      // Helper: find deepest contact between two composite 4-part hitboxes (broadphase 0.11m)
      const findBestContact = (partsA, partsB) => {
        let best = null;
        for (let ia = 0; ia < partsA.length; ia++) {
          const pa = partsA[ia];
          for (let ib = 0; ib < partsB.length; ib++) {
            const pb = partsB[ib];
            const minD = pa.r + pb.r;
            const dx = pb.x - pa.x;
            const dz = pb.z - pa.z;
            const dSq = dx * dx + dz * dz;
            if (dSq >= minD * minD) continue;
            const dist = dSq > 1e-10 ? Math.sqrt(dSq) : 0.001;
            const pen = minD - dist;
            if (!best || pen > best.pen) {
              const nx = dSq > 1e-10 ? dx / dist : 1;
              const nz = dSq > 1e-10 ? dz / dist : 0;
              best = {
                pa, pb, nx, nz, pen,
                cx: pa.x + nx * (pa.r - pen * 0.5),
                cz: pa.z + nz * (pa.r - pen * 0.5),
                isWheelHook: (pa.kind !== 'chassis' || pb.kind !== 'chassis')
              };
            }
          }
        }
        return best;
      };

      // Precompute hitboxes once
      const partsList = localRobots.map(r => MaqueenPhysics.getHitboxParts(r));

      // 1. Local <-> Local (includes Shadow LAN robots!)
      for (let i = 0; i < localRobots.length; i++) {
        const a = localRobots[i];
        for (let j = i + 1; j < localRobots.length; j++) {
          const b = localRobots[j];
          if (Math.abs((a.y || 0) - (b.y || 0)) > 0.075) continue;
          const bdx = b.x - a.x;
          const bdz = b.z - a.z;
          if (bdx * bdx + bdz * bdz > 0.11 * 0.11) continue;

          const hit = findBestContact(partsList[i], partsList[j]);
          if (!hit) continue;

          const { nx, nz, pen, cx, cz, isWheelHook } = hit;

          // Contact lever arms from each robot's center
          const rAx = cx - a.x;
          const rAz = cz - a.z;
          const rBx = cx - b.x;
          const rBz = cz - b.z;

          // Check wheelie / ramp climb OR aggressive wheel-on-wheel climb-over!
          const aVelIntoB = a.vx * nx + a.vz * nz;
          const bVelIntoA = -(b.vx * nx + b.vz * nz);
          const pushA = Math.max(0, driveForceAlong(a, nx, nz));
          const pushB = Math.max(0, driveForceAlong(b, -nx, -nz));
          const wheelClimbA = isWheelHook && pushA > 0.55 && pen > 0.004 && Math.abs(a.pitch || 0) > 0.10;
          const wheelClimbB = isWheelHook && pushB > 0.55 && pen > 0.004 && Math.abs(b.pitch || 0) > 0.10;
          const aClimbingB = (isNoseLifted(a, b.y) || wheelClimbA) && (aVelIntoB > 0.04 || pushA > 0.25);
          const bClimbingA = (isNoseLifted(b, a.y) || wheelClimbB) && (bVelIntoA > 0.04 || pushB > 0.25);

          if (aClimbingB || bClimbingA) {
            const climber = aClimbingB ? a : b;
            const under = aClimbingB ? b : a;
            const cnx = aClimbingB ? nx : -nx;
            const cnz = aClimbingB ? nz : -nz;
            const rideHeight = (under.y || 0) + Math.min(0.040, 0.014 + pen * 0.95);
            if (climber.y < rideHeight) {
              climber.y = rideHeight;
              climber.vy = Math.max(climber.vy, 0.18);
              climber.grounded = false;
            }
            const s = Math.sin(climber.theta || 0);
            const c = Math.cos(climber.theta || 0);
            const offCenter = cnx * c - cnz * s;
            climber.pitchVel -= 4.8 * Math.min(1, pen / 0.018 + 0.35);
            climber.rollVel += (offCenter >= 0 ? 1 : -1) * (5.2 + Math.abs(offCenter) * 7.0);
            // Also tip the underneath robot when climbed from the side/wheel!
            under.rollVel -= (offCenter >= 0 ? 1 : -1) * 3.8;
            under.x += cnx * pen * 0.25;
            under.z += cnz * pen * 0.25;
            a.colliding = true;
            b.colliding = true;
            continue;
          }

          // Composite rigid-body separation + normal & rough tangential friction impulses!
          const invMA = 1 / Math.max(0.05, a.params.mass);
          const invMB = 1 / Math.max(0.05, b.params.mass);
          const invIA = 1 / Math.max(1e-5, a.Iz || 0.00025);
          const invIB = 1 / Math.max(1e-5, b.Iz || 0.00025);
          const invSum = invMA + invMB;

          const pushDiff = pushA - pushB;
          const shareB = Math.max(0.28, Math.min(0.76, (invMB / invSum) + pushDiff * 0.24));
          const shareA = 1 - shareB;

          a.x -= nx * pen * shareA;
          a.z -= nz * pen * shareA;
          b.x += nx * pen * shareB;
          b.z += nz * pen * shareB;

          // Velocity of contact point on each body
          const vAx = a.vx + (a.omega || 0) * rAz;
          const vAz = a.vz - (a.omega || 0) * rAx;
          const vBx = b.vx + (b.omega || 0) * rBz;
          const vBz = b.vz - (b.omega || 0) * rBx;

          const rvx = vBx - vAx;
          const rvz = vBz - vAz;
          const vn = rvx * nx + rvz * nz;

          // Cross products (r x n)_y = r_z * n_x - r_x * n_z
          const rAxN = rAz * nx - rAx * nz;
          const rBxN = rBz * nx - rBx * nz;
          const denomN = invSum + rAxN * rAxN * invIA + rBxN * rBxN * invIB;

          let jNormal = 0;
          if (vn < 0) {
            const impactSpeed = -vn;
            if (impactSpeed > 0.04) {
              a.lastImpactSpeed = Math.max(a.lastImpactSpeed || 0, impactSpeed);
              b.lastImpactSpeed = Math.max(b.lastImpactSpeed || 0, impactSpeed);
            }
            jNormal = -(1 + restitution) * vn / denomN;
            a.vx -= jNormal * invMA * nx;
            a.vz -= jNormal * invMA * nz;
            b.vx += jNormal * invMB * nx;
            b.vz += jNormal * invMB * nz;
            // Realistic damped off-center spin (no wild spinning bug!)
            const dOmA = Math.max(-1.6, Math.min(1.6, -rAxN * jNormal * invIA * 0.22));
            const dOmB = Math.max(-1.6, Math.min(1.6, +rBxN * jNormal * invIB * 0.22));
            a.omega = Math.max(-4.5, Math.min(4.5, a.omega + dOmA));
            b.omega = Math.max(-4.5, Math.min(4.5, b.omega + dOmB));
          }

          // Rough Coulomb tangential friction ONLY proportional to real contact pressure (no energy injection!)
          if (jNormal > 1e-5) {
            const tx = -nz;
            const tz = nx;
            const vt = rvx * tx + rvz * tz;
            const rAxT = rAz * tx - rAx * tz;
            const rBxT = rBz * tx - rBx * tz;
            const denomT = invSum + rAxT * rAxT * invIA + rBxT * rBxT * invIB;
            const maxFric = jNormal * (isWheelHook ? muContact * 1.25 : muContact);
            const jTan = Math.max(-maxFric, Math.min(maxFric, -vt / denomT));

            a.vx -= jTan * invMA * tx;
            a.vz -= jTan * invMA * tz;
            b.vx += jTan * invMB * tx;
            b.vz += jTan * invMB * tz;
            const dOmAT = Math.max(-1.2, Math.min(1.2, -rAxT * jTan * invIA * 0.16));
            const dOmBT = Math.max(-1.2, Math.min(1.2, +rBxT * jTan * invIB * 0.16));
            a.omega = Math.max(-4.5, Math.min(4.5, a.omega + dOmAT));
            b.omega = Math.max(-4.5, Math.min(4.5, b.omega + dOmBT));
          }

          // Realistic sumo pushing with gentle off-center turning
          if (pushA > 0.10 && pushA > pushB) {
            const targetPushV = Math.min(0.18, (pushA - pushB) * 0.17);
            const curBv = b.vx * nx + b.vz * nz;
            if (curBv < targetPushV) {
              const dv = (targetPushV - curBv) * 0.40;
              b.vx += nx * dv;
              b.vz += nz * dv;
              b.omega = Math.max(-3.8, Math.min(3.8, b.omega + rBxN * dv * 5.0));
            }
            const curAv = a.vx * nx + a.vz * nz;
            if (curAv > targetPushV) {
              const slow = (curAv - targetPushV) * 0.45;
              a.vx -= nx * slow;
              a.vz -= nz * slow;
            }
          } else if (pushB > 0.10 && pushB > pushA) {
            const targetPushV = Math.min(0.18, (pushB - pushA) * 0.17);
            const curAv = -(a.vx * nx + a.vz * nz);
            if (curAv < targetPushV) {
              const dv = (targetPushV - curAv) * 0.40;
              a.vx -= nx * dv;
              a.vz -= nz * dv;
              a.omega = Math.max(-3.8, Math.min(3.8, a.omega - rAxN * dv * 5.0));
            }
            const curBv = -(b.vx * nx + b.vz * nz);
            if (curBv > targetPushV) {
              const slow = (curBv - targetPushV) * 0.45;
              b.vx += nx * slow;
              b.vz += nz * slow;
            }
          }

          const limA = a.params.arenaHalfSize - 0.044;
          const limB = b.params.arenaHalfSize - 0.044;
          a.x = Math.max(-limA, Math.min(limA, a.x));
          a.z = Math.max(-limA, Math.min(limA, a.z));
          b.x = Math.max(-limB, Math.min(limB, b.x));
          b.z = Math.max(-limB, Math.min(limB, b.z));

          a.colliding = true;
          b.colliding = true;
        }
      }

      return lanHits;
    }
  }

  global.MaqueenPhysics = MaqueenPhysics;
})(window);
