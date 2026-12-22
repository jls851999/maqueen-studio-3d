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
        grip: 0.55,             // Tire-to-track-mat static friction coefficient (smooth glossy mat)
        lateralGripRatio: 0.54, // Narrow tires slide noticeably in fast corners & sudden pivots
        rollingDrag: 0.038,     // Caster wheel + gearbox rolling resistance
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
      if (!obstacles || !obstacles.length) {
        return { height: 0, nx: 0, ny: 1, nz: 0, onStructure: false };
      }
      const refY = currentY !== null ? currentY : (this.y || 0);

      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (obs.type !== 'ramp' && obs.type !== 'prism' && obs.type !== 'bridge' && obs.type !== 'platform') continue;
        const rot = obs.rot || 0;
        const cosR = Math.cos(-rot);
        const sinR = Math.sin(-rot);
        const relX = x - obs.x;
        const relZ = z - obs.z;
        const lx = relX * cosR - relZ * sinR;
        const lz = relX * sinR + relZ * cosR;

        const hx = (obs.w || 0.24) * 0.5;
        const hz = (obs.d || 0.30) * 0.5;
        const h = obs.h || 0.05;
        const baseY = obs.y || 0;
        if (Math.abs(lx) > hx + 0.025 || Math.abs(lz) > hz + 0.025) continue;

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
        if (surfH > bestH && surfH <= refY + 0.036) {
          bestH = surfH;
          onStructure = true;
          const cosW = Math.cos(rot);
          const sinW = Math.sin(rot);
          bestNx = lnx * cosW - lnz * sinW;
          bestNy = lny;
          bestNz = lnx * sinW + lnz * cosW;
        }
      }
      return { height: bestH, nx: bestNx, ny: bestNy, nz: bestNz, onStructure };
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
      // 1. Line-tracking IR sensors (5-point kernel across 3.5mm spot for realistic edge transition)
      if (trackSampler) {
        const pos = this.getIRSensorWorldPositions();
        const r = this.params.irSpotRadius;
        const sampleSpot = (wx, wz) => {
          const l0 = trackSampler.sampleLuminance(wx, wz);
          const l1 = trackSampler.sampleLuminance(wx + r, wz);
          const l2 = trackSampler.sampleLuminance(wx - r, wz);
          const l3 = trackSampler.sampleLuminance(wx, wz + r);
          const l4 = trackSampler.sampleLuminance(wx, wz - r);
          return (l0 * 2 + l1 + l2 + l3 + l4) / 6;
        };
        this.irLeftLum = sampleSpot(pos.left.x, pos.left.z);
        this.irRightLum = sampleSpot(pos.right.x, pos.right.z);
        // Official Maqueen V4 polarity: 0 = black line, 1 = white background
        // Apply slight Schmitt-trigger hysteresis (0.42 / 0.50) like comparator LM393
        this.irLeft = this.irLeft === 0 ? (this.irLeftLum > 0.50 ? 1 : 0) : (this.irLeftLum < 0.42 ? 0 : 1);
        this.irRight = this.irRight === 0 ? (this.irRightLum > 0.50 ? 1 : 0) : (this.irRightLum < 0.42 ? 0 : 1);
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
      // Oriented bounding box in XZ
      const rot = obs.rot || 0;
      const cosR = Math.cos(-rot);
      const sinR = Math.sin(-rot);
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

      // Stribeck static -> kinetic friction drop (high-grip textured surface on 3D bridges/ramps/platforms!)
      const onStruct = !!this.onStructure;
      const stribeck = (absSlip) => onStruct
        ? (0.90 + 0.10 * Math.exp(-Math.pow(absSlip / 0.08, 1.6)))
        : (0.68 + 0.32 * Math.exp(-Math.pow(absSlip / 0.055, 1.6)));
      const effectiveGrip = onStruct ? Math.max(1.05, p.grip * 1.95) : p.grip;
      const muL = effectiveGrip * stribeck(Math.abs(slipL));
      const muR = effectiveGrip * stribeck(Math.abs(slipR));

      // Motor stall torque limit (N20 at 4.5V)
      const maxMotorForce = 1.65 * (this.effectiveVoltage / 4.5);
      const fCapL = Math.min(muL * normalL, maxMotorForce);
      const fCapR = Math.min(muR * normalR, maxMotorForce);

      const slipGain = onStruct ? 10.5 : 7.4; // Firm grip on textured bridge/ramp surface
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
      const avgUtil = Math.min(0.94, 0.5 * (utilL + utilR));
      const latEllipseScale = Math.sqrt(Math.max(0.16, 1 - avgUtil * avgUtil));
      const latStribeck = stribeck(Math.abs(vLeft) * 1.4);

      const maxLatForce = effectiveGrip * p.lateralGripRatio * (normalL + normalR) * latEllipseScale * latStribeck;
      // Cornering stiffness (soft enough to let realistic lateral drift develop at high speed)
      const rawFLat = -vLeft * 20.0 * p.mass;
      const fLeft = Math.max(-maxLatForce, Math.min(maxLatForce, rawFLat));

      // 6. Subtle deterministic surface texture & front caster micro-perturbations (no laser-rail driving!)
      const speedAbs = Math.hypot(vFwd, vLeft);
      const floorRipple =
        Math.sin(this.x * 37.0 + this.z * 23.0) * 0.55 +
        Math.cos(this.x * 61.0 - this.z * 47.0) * 0.45;
      // Speed-scaled yaw perturbation from floor seams & front steel ball caster chatter
      const surfaceYawNoise = floorRipple * 0.0012 * Math.min(1.5, speedAbs / 0.14);
      const surfaceLatNoise = Math.sin(this.x * 29.0 - this.z * 53.0) * 0.015 * Math.min(1.4, speedAbs / 0.16);

      // 6b. 3D Terrain surface & gravity coupling (ramps, prisms, bridges, airborne, flipped)
      const tractionScale = this.grounded ? (this.flipped ? 0.08 : 1.0) : 0.0;
      const gn = this.groundNormal;
      // 1:150 geared N20 drive wheels hold slopes well on textured bridges/ramps without sliding down like ice
      const slopeGScale = onStruct ? 0.42 : 1.0;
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

      // 7b. Real Pitch / Roll Dynamics: Wheelies (micro:bit lifts up on fast accel/reverse!),
      //     terrain slope tilt, airborne rotation, and full combat flipping!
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
        // Settled upside-down or on side: gravity pulls toward nearest inverted rest (±PI)
        const targetFlipRoll = Math.abs(this.roll) >= Math.abs(this.pitch)
          ? (this.roll >= 0 ? Math.PI : -Math.PI)
          : 0;
        const targetFlipPitch = Math.abs(this.pitch) > Math.abs(this.roll)
          ? (this.pitch >= 0 ? Math.PI : -Math.PI)
          : 0;
        // Rapid motor reversal rocks the flipped robot slightly
        const rockTorque = ((this.cmdLeft + this.cmdRight) / 510) * 2.4;
        this.pitchVel += ((targetFlipPitch - this.pitch) * 32 - this.pitchVel * 4.5 + rockTorque) * dt;
        this.rollVel += ((targetFlipRoll - this.roll) * 32 - this.rollVel * 4.5) * dt;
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

      const newVFwd = vFwd + aFwd * dt;
      const newVLeft = vLeft + aLeft * dt;
      this.omega += alphaYaw * dt;

      // Clamp micro-jitter near zero when stopped on flat ground
      const stoppedCmd = Math.abs(this.cmdLeft) < p.pwmDeadzone && Math.abs(this.cmdRight) < p.pwmDeadzone;
      let finalVFwd = newVFwd;
      let finalVLeft = newVLeft;
      if (this.grounded && Math.abs(slopeAccelFwd) < 0.05 && stoppedCmd &&
          Math.abs(finalVFwd) < 0.003 && Math.abs(finalVLeft) < 0.003 && Math.abs(this.omega) < 0.02) {
        finalVFwd = 0;
        finalVLeft = 0;
        this.omega = 0;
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
          this.vy = -this.vy * 0.24;
          this.y = floorY + 0.0015;
          this.pitchVel += (Math.random() - 0.5) * 1.2;
        } else {
          this.y = floorY;
          this.vy = 0;
          this.grounded = true;
        }
      } else {
        this.grounded = false;
      }

      if (prevFlipped !== this.flipped && this.flipped) {
        this.vy = Math.max(this.vy, 0.22);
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

        // 3D Prisms, Bridges, and Platforms are drivable surfaces (over or underneath!)
        if (obs.type === 'prism' || obs.type === 'bridge' || obs.type === 'platform') continue;

        // Skip solid obstacles floating clearly above the robot, or below a robot driving on an upper level
        const obsBaseY = obs.y || 0;
        const obsTopY = obsBaseY + (obs.h || 0.10);
        if (obsBaseY > (this.y || 0) + 0.072 || (this.y || 0) > obsTopY - 0.008) continue;

        // 3D Ramps are drivable from the slope side; only the steep back vertical wall blocks when low
        if (obs.type === 'ramp') {
          const rot = obs.rot || 0;
          const cosR = Math.cos(-rot);
          const sinR = Math.sin(-rot);
          const relX = this.x - obs.x;
          const relZ = this.z - obs.z;
          const lx = relX * cosR - relZ * sinR;
          const lz = relX * sinR + relZ * cosR;
          const hx = (obs.w || 0.24) * 0.5;
          const hz = (obs.d || 0.34) * 0.5;
          const h = obs.h || 0.050;
          if (Math.abs(lx) < hx + robotRadius * 0.6 && lz > hz - 0.01 && lz < hz + robotRadius && (this.y || 0) < obsBaseY + h - 0.018) {
            const pen = (hz + robotRadius) - lz;
            const cosW = Math.cos(rot);
            const sinW = Math.sin(rot);
            const nx = -sinW;
            const nz = cosW;
            this.x += nx * pen;
            this.z += nz * pen;
            const vn = this.vx * nx + this.vz * nz;
            if (vn < 0) {
              this.vx -= 1.2 * vn * nx;
              this.vz -= 1.2 * vn * nz;
            }
            this.colliding = true;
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
          // Circle vs Oriented Box in XZ
          const rot = obs.rot || 0;
          const cosR = Math.cos(-rot);
          const sinR = Math.sin(-rot);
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
            const cosW = Math.cos(rot);
            const sinW = Math.sin(rot);
            const nx = lnx * cosW - lnz * sinW;
            const nz = lnx * sinW + lnz * cosW;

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
     * Resolve rigid-body collisions between all local robots and against remote networked robots.
     * Realistic Maqueen behavior:
     * - Normal flat collisions PUSH the other robot like real sumo robots (NO random flipping!).
     * - Climbing ON TOP of another robot (via rapid forward-reverse wheelie nose-lift or jumping off a ramp)
     *   lifts the climbing robot onto the opponent and can tip/flip it over!
     * Returns an array of LAN push/climb impulses to forward to remote peers.
     */
    static resolveRobotCollisions(localRobots, remoteRobots = []) {
      const R = 0.044;
      const minDist = R * 2;
      const minDistSq = minDist * minDist;
      const restitution = 0.04; // Real ABS plastic chassis (nearly inelastic, no rubber-ball bounce!)
      const lanHits = [];

      const driveForceAlong = (rob, nx, nz) => {
        if (!rob || rob.flipped) return 0;
        const avgCmd = ((rob.cmdLeft || 0) + (rob.cmdRight || 0)) * 0.5 / 255;
        if (Math.abs(avgCmd) < 0.08) return 0;
        const fx = Math.sin(rob.theta || 0);
        const fz = Math.cos(rob.theta || 0);
        return avgCmd * (fx * nx + fz * nz);
      };

      const isNoseLifted = (rob, otherY) => {
        // True ONLY on an aggressive reverse->forward wheelie (>15 deg) or jumping from a ramp!
        return ((rob.pitch || 0) < -0.26) || ((rob.y || 0) > (otherY || 0) + 0.014);
      };

      // 1. Local <-> Local robot pairs
      for (let i = 0; i < localRobots.length; i++) {
        const a = localRobots[i];
        for (let j = i + 1; j < localRobots.length; j++) {
          const b = localRobots[j];
          if (Math.abs((a.y || 0) - (b.y || 0)) > 0.075) continue;

          let dx = b.x - a.x;
          let dz = b.z - a.z;
          let distSq = dx * dx + dz * dz;
          if (distSq >= minDistSq) continue;

          if (distSq < 1e-10) { dx = 0.001; dz = 0; distSq = 1e-6; }
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;
          const pen = minDist - dist;

          // Check if either robot is doing a deliberate wheelie / ramp climb ON TOP of the other!
          const aVelIntoB = a.vx * nx + a.vz * nz;
          const bVelIntoA = -(b.vx * nx + b.vz * nz);
          const aClimbingB = isNoseLifted(a, b.y) && (aVelIntoB > 0.05 || driveForceAlong(a, nx, nz) > 0.25);
          const bClimbingA = isNoseLifted(b, a.y) && (bVelIntoA > 0.05 || driveForceAlong(b, -nx, -nz) > 0.25);

          if (aClimbingB || bClimbingA) {
            const climber = aClimbingB ? a : b;
            const under = aClimbingB ? b : a;
            const cnx = aClimbingB ? nx : -nx;
            const cnz = aClimbingB ? nz : -nz;
            const rideHeight = (under.y || 0) + Math.min(0.036, 0.012 + pen * 0.85);
            if (climber.y < rideHeight) {
              climber.y = rideHeight;
              climber.vy = Math.max(climber.vy, 0.14);
              climber.grounded = false;
            }
            const s = Math.sin(climber.theta || 0);
            const c = Math.cos(climber.theta || 0);
            const offCenter = cnx * c - cnz * s;
            climber.pitchVel -= 4.2 * Math.min(1, pen / 0.02 + 0.3);
            climber.rollVel += (offCenter >= 0 ? 1 : -1) * (4.5 + Math.abs(offCenter) * 6.5);
            under.x += cnx * pen * 0.2;
            under.z += cnz * pen * 0.2;
            a.colliding = true;
            b.colliding = true;
            continue;
          }

          // Standard flat ABS-to-ABS collision: REALISTIC WEIGHTED PUSHING (no catapulting!)
          const invMA = 1 / Math.max(0.05, a.params.mass);
          const invMB = 1 / Math.max(0.05, b.params.mass);
          const invSum = invMA + invMB;

          const pushA = Math.max(0, driveForceAlong(a, nx, nz));
          const pushB = Math.max(0, driveForceAlong(b, -nx, -nz));
          const pushDiff = pushA - pushB;
          const shareB = Math.max(0.30, Math.min(0.75, (invMB / invSum) + pushDiff * 0.22));
          const shareA = 1 - shareB;

          a.x -= nx * pen * shareA;
          a.z -= nz * pen * shareA;
          b.x += nx * pen * shareB;
          b.z += nz * pen * shareB;

          // Inelastic momentum exchange along contact normal
          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const vn = rvx * nx + rvz * nz;

          if (vn < 0) {
            const jImp = -(1 + restitution) * vn / invSum;
            a.vx -= jImp * invMA * nx;
            a.vz -= jImp * invMA * nz;
            b.vx += jImp * invMB * nx;
            b.vz += jImp * invMB * nz;

            const tx = -nz;
            const tz = nx;
            const vt = rvx * tx + rvz * tz;
            const spinKick = Math.max(-2.2, Math.min(2.2, vt * 5.0));
            a.omega -= spinKick * (invMA / invSum);
            b.omega += spinKick * (invMB / invSum);
          }

          // Realistic steady sumo pushing: pusher slows down (2x mass + friction) and matches pushed speed
          if (pushA > 0.12 && pushA > pushB) {
            const targetPushV = Math.min(0.16, (pushA - pushB) * 0.15);
            const curBv = b.vx * nx + b.vz * nz;
            if (curBv < targetPushV) {
              const dv = (targetPushV - curBv) * 0.35;
              b.vx += nx * dv;
              b.vz += nz * dv;
            }
            // Pusher feels the heavy weight of the other 128g robot!
            const curAv = a.vx * nx + a.vz * nz;
            if (curAv > targetPushV) {
              const slow = (curAv - targetPushV) * 0.45;
              a.vx -= nx * slow;
              a.vz -= nz * slow;
            }
          } else if (pushB > 0.12 && pushB > pushA) {
            const targetPushV = Math.min(0.16, (pushB - pushA) * 0.15);
            const curAv = -(a.vx * nx + a.vz * nz);
            if (curAv < targetPushV) {
              const dv = (targetPushV - curAv) * 0.35;
              a.vx -= nx * dv;
              a.vz -= nz * dv;
            }
            const curBv = -(b.vx * nx + b.vz * nz);
            if (curBv > targetPushV) {
              const slow = (curBv - targetPushV) * 0.45;
              b.vx += nx * slow;
              b.vz += nz * slow;
            }
          }

          const limA = a.params.arenaHalfSize - R;
          const limB = b.params.arenaHalfSize - R;
          a.x = Math.max(-limA, Math.min(limA, a.x));
          a.z = Math.max(-limA, Math.min(limA, a.z));
          b.x = Math.max(-limB, Math.min(limB, b.x));
          b.z = Math.max(-limB, Math.min(limB, b.z));

          a.colliding = true;
          b.colliding = true;
        }
      }

      // 2. Local <-> Remote (LAN multiplayer) robots
      if (!remoteRobots || !remoteRobots.length) return lanHits;
      for (let i = 0; i < localRobots.length; i++) {
        const a = localRobots[i];
        const invMA = 1 / Math.max(0.05, a.params.mass);
        for (let j = 0; j < remoteRobots.length; j++) {
          const r = remoteRobots[j];
          if (Math.abs((a.y || 0) - (r.y || 0)) > 0.075) continue;

          let dx = r.x - a.x;
          let dz = r.z - a.z;
          let distSq = dx * dx + dz * dz;
          if (distSq >= minDistSq) continue;

          if (distSq < 1e-10) { dx = 0.001; dz = 0; distSq = 1e-6; }
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;
          const pen = minDist - dist;

          const aVelIntoR = a.vx * nx + a.vz * nz;
          const pushA = Math.max(0, driveForceAlong(a, nx, nz));

          // Wheelie climb-over onto remote robot!
          if (isNoseLifted(a, r.y) && (aVelIntoR > 0.05 || pushA > 0.25)) {
            const rideHeight = (r.y || 0) + Math.min(0.036, 0.012 + pen * 0.85);
            if (a.y < rideHeight) {
              a.y = rideHeight;
              a.vy = Math.max(a.vy, 0.14);
              a.grounded = false;
            }
            const s = Math.sin(a.theta || 0);
            const c = Math.cos(a.theta || 0);
            const offCenter = nx * c - nz * s;
            a.pitchVel -= 4.2 * Math.min(1, pen / 0.02 + 0.3);
            a.rollVel += (offCenter >= 0 ? 1 : -1) * (4.5 + Math.abs(offCenter) * 6.5);
            a.colliding = true;
            continue;
          }

          const invMR = 1 / Math.max(0.05, r.mass || 0.1275);
          const invSum = invMA + invMR;

          // Realistic separation: pusher slows down naturally against the 128g opponent
          const localBack = pushA > 0.12 ? 0.42 : 0.60;
          a.x -= nx * pen * localBack;
          a.z -= nz * pen * localBack;

          const rvx = (r.vx || 0) - a.vx;
          const rvz = (r.vz || 0) - a.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const jImp = -(1 + restitution) * vn / invSum;
            a.vx -= jImp * invMA * nx * 0.8;
            a.vz -= jImp * invMA * nz * 0.8;
            const vt = rvx * (-nz) + rvz * nx;
            a.omega -= Math.max(-2.2, Math.min(2.2, vt * 5.0)) * (invMA / invSum);
          }

          // Slow pusher to realistic pushing speed (~0.14 m/s) and send gentle realistic push to remote PC
          if (pushA > 0.10 || pen > 0.002) {
            const targetPushV = Math.min(0.15, Math.max(0.04, pushA * 0.14));
            const curAv = a.vx * nx + a.vz * nz;
            if (curAv > targetPushV) {
              const slow = (curAv - targetPushV) * 0.5;
              a.vx -= nx * slow;
              a.vz -= nz * slow;
            }
            const pushDx = nx * Math.min(0.008, pen * 0.55);
            const pushDz = nz * Math.min(0.008, pen * 0.55);
            // Apply immediate local push to remote robot's local MaqueenPhysics proxy (0 ms visual response!)
            if (typeof r.applyExternalImpulse === 'function') {
              r.applyExternalImpulse(nx * targetPushV * 0.45, 0, nz * targetPushV * 0.45, 0, 0, pushDx, pushDz);
            }
            if (r._peerId) {
              lanHits.push({
                targetPeerId: r._peerId,
                targetBoardId: r._boardId,
                dx: pushDx,
                dz: pushDz,
                ix: nx * targetPushV * 0.45,
                iy: 0,
                iz: nz * targetPushV * 0.45,
                dPitch: 0,
                dRoll: 0
              });
            }
          }

          const limA = a.params.arenaHalfSize - R;
          a.x = Math.max(-limA, Math.min(limA, a.x));
          a.z = Math.max(-limA, Math.min(limA, a.z));
          a.colliding = true;
        }
      }
      return lanHits;
    }
  }

  global.MaqueenPhysics = MaqueenPhysics;
})(window);
