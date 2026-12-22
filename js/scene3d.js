/**
 * Ultra-Realistic Three.js 3D Scene for DFRobot Maqueen Lite V4.2 + BBC micro:bit V2
 * Scale: 1 Three.js unit = 1 meter (exact millimeter proportions).
 */
(function (global) {
  'use strict';

  class Maqueen3DModel {
    constructor(robotId, accentColor = 0x10b981) {
      this.robotId = robotId;
      this.group = new THREE.Group();
      this.group.userData = { type: 'robot', robotId };
      this.interactables = [];
      this.ledMeshes = []; // 5x5 matrix [y][x]
      this.neopixelMeshes = [];
      this.neopixelLights = [];
      this.headlightL = null;
      this.headlightR = null;
      this.irLedL = null;
      this.irLedR = null;
      this.wheelL = null;
      this.wheelR = null;
      this.servoArm1 = null;
      this.servoArm2 = null;
      this.ultrasonicCone = null;
      this.ultrasonicHitDot = null;
      this.btnMeshes = {};
      this.underglowLight = null;

      this._build(accentColor);
    }

    _build(accentColor) {
      const matBlackPcb = new THREE.MeshStandardMaterial({ color: 0x171b22, roughness: 0.42, metalness: 0.15 });
      const matDarkPlastic = new THREE.MeshStandardMaterial({ color: 0x222731, roughness: 0.55, metalness: 0.08 });
      const matBrass = new THREE.MeshStandardMaterial({ color: 0xd4a24c, roughness: 0.3, metalness: 0.85 });
      const matGold = new THREE.MeshStandardMaterial({ color: 0xf5c542, roughness: 0.25, metalness: 0.9 });
      const matSilver = new THREE.MeshStandardMaterial({ color: 0xd8dee9, roughness: 0.28, metalness: 0.88 });
      const matRubber = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.88, metalness: 0.02 });
      const matRim = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.35, metalness: 0.1 });
      const matPom = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.05 });
      const matBluePcb = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35, metalness: 0.2 });
      const matBattery = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.35, metalness: 0.25 });

      const wheelR = 0.021; // 21 mm radius (42 mm diameter)
      const axleY = wheelR; // 0.021 m above ground
      const chassisY = 0.017;

      // 1. Main PCB Chassis (81mm wide x 85mm long; centered slightly ahead of drive axle)
      // Drive axle is at local z = 0. Chassis spans z = -0.032 to +0.053 (length 85mm)
      const chassisShape = new THREE.Shape();
      const hw = 0.033; // PCB width ~66mm between wheels
      const frontZ = 0.049;
      const rearZ = -0.034;
      chassisShape.moveTo(-hw + 0.008, rearZ);
      chassisShape.lineTo(hw - 0.008, rearZ);
      chassisShape.quadraticCurveTo(hw, rearZ, hw, rearZ + 0.008);
      chassisShape.lineTo(hw, 0.014);
      chassisShape.lineTo(0.027, 0.024);
      chassisShape.lineTo(0.022, frontZ - 0.006);
      chassisShape.quadraticCurveTo(0.022, frontZ, 0.014, frontZ);
      chassisShape.lineTo(-0.014, frontZ);
      chassisShape.quadraticCurveTo(-0.022, frontZ, -0.022, frontZ - 0.006);
      chassisShape.lineTo(-0.027, 0.024);
      chassisShape.lineTo(-hw, 0.014);
      chassisShape.lineTo(-hw, rearZ + 0.008);
      chassisShape.quadraticCurveTo(-hw, rearZ, -hw + 0.008, rearZ);

      const pcbGeo = new THREE.ExtrudeGeometry(chassisShape, { depth: 0.0022, bevelEnabled: true, bevelThickness: 0.0004, bevelSize: 0.0004, bevelSegments: 2 });
      pcbGeo.rotateX(Math.PI / 2);
      const pcbMesh = new THREE.Mesh(pcbGeo, matBlackPcb);
      pcbMesh.position.y = chassisY + 0.0022;
      pcbMesh.castShadow = true;
      pcbMesh.receiveShadow = true;
      this.group.add(pcbMesh);

      // Subtle accent stripe on rear PCB to identify multi-robots
      const idBar = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0008, 0.003), new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.4 }));
      idBar.position.set(0, chassisY + 0.0026, -0.029);
      this.group.add(idBar);

      // 2. Dual N20 All-Metal Gear Motors (under PCB at z = 0)
      const motorGeo = new THREE.BoxGeometry(0.026, 0.010, 0.012);
      const motorL = new THREE.Mesh(motorGeo, matBrass);
      motorL.position.set(0.016, axleY, 0);
      motorL.castShadow = true;
      this.group.add(motorL);
      const motorR = new THREE.Mesh(motorGeo, matBrass);
      motorR.position.set(-0.016, axleY, 0);
      motorR.castShadow = true;
      this.group.add(motorR);

      // Motor mounting brackets
      const bracketGeo = new THREE.BoxGeometry(0.012, 0.014, 0.016);
      const bL = new THREE.Mesh(bracketGeo, matDarkPlastic);
      bL.position.set(0.024, axleY + 0.001, 0);
      this.group.add(bL);
      const bR = new THREE.Mesh(bracketGeo, matDarkPlastic);
      bR.position.set(-0.024, axleY + 0.001, 0);
      this.group.add(bR);

      // 3. Detailed 42mm x 7mm Wheels with rubber tread & visible spokes
      const buildWheel = (sideSign) => {
        const wGroup = new THREE.Group();
        // Tire
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.007, 32), matRubber);
        tire.rotation.z = Math.PI / 2;
        tire.castShadow = true;
        wGroup.add(tire);

        // ABS White/Grey Rim
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0148, 0.0148, 0.0074, 24), matRim);
        rim.rotation.z = Math.PI / 2;
        wGroup.add(rim);

        // 5 spokes + dark slots so rotation is crystal clear
        const spokeMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.0078, 0.0024, 0.012), spokeMat);
          spoke.position.set(0, Math.cos(ang) * 0.0075, Math.sin(ang) * 0.0075);
          spoke.rotation.x = ang;
          wGroup.add(spoke);
        }

        // Hub cap
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.0085, 16), matDarkPlastic);
        hub.rotation.z = Math.PI / 2;
        wGroup.add(hub);

        // Tire tread notches
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          const notch = new THREE.Mesh(new THREE.BoxGeometry(0.0072, 0.0012, 0.0014), matDarkPlastic);
          notch.position.set(0, Math.cos(a) * (wheelR - 0.0002), Math.sin(a) * (wheelR - 0.0002));
          notch.rotation.x = a;
          wGroup.add(notch);
        }

        // Track width 74mm -> +/- 37mm from centerline
        wGroup.position.set(sideSign * 0.037, axleY, 0);
        return wGroup;
      };

      this.wheelL = buildWheel(+1); // Local +X = Left
      this.wheelR = buildWheel(-1); // Local -X = Right
      this.group.add(this.wheelL);
      this.group.add(this.wheelR);

      // 4. Front POM Caster Wheel (at z = +0.034)
      const casterMount = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.009, 16), matSilver);
      casterMount.position.set(0, 0.0115, 0.036);
      this.group.add(casterMount);
      const casterBall = new THREE.Mesh(new THREE.SphereGeometry(0.0062, 16, 16), matPom);
      casterBall.position.set(0, 0.0062, 0.036);
      this.group.add(casterBall);

      // 5. Rear 3xAAA Battery Holder (top rear behind micro:bit)
      const battBox = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.013, 0.034), matDarkPlastic);
      battBox.position.set(0, chassisY + 0.009, -0.015);
      battBox.castShadow = true;
      this.group.add(battBox);

      for (let i = -1; i <= 1; i++) {
        const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.044, 14), matBattery);
        cell.rotation.z = Math.PI / 2;
        cell.position.set(0, chassisY + 0.011, -0.015 + i * 0.0108);
        this.group.add(cell);
      }

      // 6. Edge Connector + BBC micro:bit V2 (tilted ~10° back, 52mm wide x 42mm tall)
      const connector = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.009, 0.009), matDarkPlastic);
      connector.position.set(0, chassisY + 0.007, 0.006);
      this.group.add(connector);

      const mbGroup = new THREE.Group();
      mbGroup.position.set(0, chassisY + 0.010, 0.006);
      mbGroup.rotation.x = -0.18; // Slight realistic tilt toward user
      this.group.add(mbGroup);

      // micro:bit V2 PCB (52mm x 42mm x 1.6mm)
      const mbPcb = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.042, 0.0018), matBlackPcb);
      mbPcb.position.set(0, 0.021, 0);
      mbPcb.castShadow = true;
      mbGroup.add(mbPcb);

      // Gold bottom edge connector pads
      const goldStrip = new THREE.Mesh(new THREE.BoxGeometry(0.050, 0.007, 0.0021), matGold);
      goldStrip.position.set(0, 0.004, 0);
      mbGroup.add(goldStrip);

      // Coloured silkscreen top corner accent (micro:bit V2 signature)
      const cornerAccent = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.004, 0.0021), new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.4 }));
      cornerAccent.position.set(-0.018, 0.039, 0);
      mbGroup.add(cornerAccent);

      // micro:bit 5x5 Red LED Matrix (facing forward +Z AND subtly readable from behind via rear indicator)
      // Note: On real Maqueen, LED matrix faces FORWARD (+Z) when plugged in!
      this.ledMeshes = [];
      const ledBaseGeo = new THREE.BoxGeometry(0.0024, 0.0024, 0.0008);
      for (let row = 0; row < 5; row++) {
        const rowArr = [];
        for (let col = 0; col < 5; col++) {
          const mat = new THREE.MeshStandardMaterial({
            color: 0x3b1111,
            emissive: 0xff1e27,
            emissiveIntensity: 0.0,
            roughness: 0.3
          });
          const mesh = new THREE.Mesh(ledBaseGeo, mat);
          // col 0 is LEFT from viewer looking at front of micro:bit (+Z looking toward -Z):
          // When looking at +Z face from front, viewer's left is +X!
          const lx = (2 - col) * 0.0042;
          const ly = 0.029 - row * 0.0042;
          mesh.position.set(lx, ly, 0.0011);
          mbGroup.add(mesh);
          rowArr.push(mesh);
        }
        this.ledMeshes.push(rowArr);
      }

      // Clickable micro:bit Button A (left of LED matrix -> local +X)
      const makeMbButton = (name, x, y, z, color, label) => {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(0.0062, 0.0062, 0.0016), matSilver);
        housing.position.set(x, y, z);
        mbGroup.add(housing);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.0022, 14), new THREE.MeshStandardMaterial({ color, roughness: 0.4 }));
        cap.rotation.x = Math.PI / 2;
        cap.position.set(x, y, z + 0.0012);
        cap.userData = { type: 'mb-button', robotId: this.robotId, button: name, label, baseZ: z + 0.0012 };
        mbGroup.add(cap);
        this.btnMeshes[name] = cap;
        this.interactables.push(cap);
      };

      makeMbButton('A', +0.0185, 0.021, 0.0012, 0x111827, 'Bouton A (micro:bit)');
      makeMbButton('B', -0.0185, 0.021, 0.0012, 0x111827, 'Bouton B (micro:bit)');

      // Gold Touch Logo (V2) at top center
      const logoCap = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.0048, 0.0012), matGold);
      logoCap.position.set(0, 0.0365, 0.0012);
      logoCap.userData = { type: 'mb-button', robotId: this.robotId, button: 'LOGO', label: 'Logo Tactile (V2)', baseZ: 0.0012 };
      mbGroup.add(logoCap);
      this.btnMeshes['LOGO'] = logoCap;
      this.interactables.push(logoCap);

      // Reset Button on back of micro:bit V2
      const resetCap = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.0022, 12), new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 }));
      resetCap.rotation.x = Math.PI / 2;
      resetCap.position.set(0.009, 0.036, -0.0016);
      resetCap.userData = { type: 'mb-button', robotId: this.robotId, button: 'RESET', label: 'Bouton Reset', baseZ: -0.0016 };
      mbGroup.add(resetCap);
      this.btnMeshes['RESET'] = resetCap;
      this.interactables.push(resetCap);

      // 7. HC-SR04 Ultrasonic Sensor at front nose (z = +0.041)
      const usGroup = new THREE.Group();
      usGroup.position.set(0, chassisY + 0.013, 0.041);
      this.group.add(usGroup);

      const usPcb = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.020, 0.0016), matBluePcb);
      usPcb.castShadow = true;
      usGroup.add(usPcb);

      const cylGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.012, 20);
      const meshInnerMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.7 });
      for (const sx of [-0.0125, 0.0125]) {
        const trans = new THREE.Mesh(cylGeo, matSilver);
        trans.rotation.x = Math.PI / 2;
        trans.position.set(sx, 0, 0.006);
        trans.castShadow = true;
        usGroup.add(trans);
        const grille = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.001, 16), meshInnerMat);
        grille.rotation.x = Math.PI / 2;
        grille.position.set(sx, 0, 0.012);
        usGroup.add(grille);
      }

      // Ultrasonic detection cone visual (toggleable)
      const coneLen = 0.40;
      const coneRad = Math.tan((15 * Math.PI) / 180) * coneLen;
      const coneGeo = new THREE.ConeGeometry(coneRad, coneLen, 24, 1, true);
      coneGeo.translate(0, -coneLen * 0.5, 0);
      coneGeo.rotateX(-Math.PI / 2);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      this.ultrasonicCone = new THREE.Mesh(coneGeo, coneMat);
      this.ultrasonicCone.position.set(0, chassisY + 0.013, 0.052);
      this.group.add(this.ultrasonicCone);

      // 8. Front Red LED Headlights (P8 Left = +X, P12 Right = -X)
      const makeHeadlight = (x) => {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x551111,
          emissive: 0xff1f1f,
          emissiveIntensity: 0.0,
          roughness: 0.2
        });
        const dome = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 12, 12), mat);
        dome.position.set(x, chassisY + 0.004, 0.044);
        this.group.add(dome);
        return dome;
      };
      this.headlightL = makeHeadlight(+0.016);
      this.headlightR = makeHeadlight(-0.016);

      // 9. 4 Under-Chassis RGB NeoPixel LEDs (P15) + floor halo light
      const neoOffsets = [
        [+0.020, 0.022],
        [-0.020, 0.022],
        [-0.024, -0.020],
        [+0.024, -0.020]
      ];
      for (const [nx, nz] of neoOffsets) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          emissive: 0x000000,
          emissiveIntensity: 1.0,
          roughness: 0.2
        });
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.002, 0.005), mat);
        led.position.set(nx, chassisY - 0.001, nz);
        this.group.add(led);
        this.neopixelMeshes.push(led);
      }

      // Soft underglow halo disc on floor (super fast & crisp without extra shadow lights)
      const haloCanvas = document.createElement('canvas');
      haloCanvas.width = 128;
      haloCanvas.height = 128;
      const hctx = haloCanvas.getContext('2d');
      const grad = hctx.createRadialGradient(64, 64, 8, 64, 64, 62);
      grad.addColorStop(0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.35)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      hctx.fillStyle = grad;
      hctx.fillRect(0, 0, 128, 128);
      const haloTex = new THREE.CanvasTexture(haloCanvas);
      const haloMat = new THREE.MeshBasicMaterial({
        map: haloTex,
        color: 0x000000,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      this.underglowHalo = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), haloMat);
      this.underglowHalo.rotation.x = -Math.PI / 2;
      this.underglowHalo.position.set(0, 0.0016, 0.004);
      this.group.add(this.underglowHalo);

      // 10. Under-nose IR Line Sensors (z = +0.026, x = +/- 0.00725) + top status LEDs!
      const makeIrSensor = (x) => {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.005, 0.007), matDarkPlastic);
        body.position.set(x, chassisY - 0.003, 0.026);
        this.group.add(body);

        // Status indicator LED on top of PCB (Green when black line detected = 0, Red when white = 1)
        const indMat = new THREE.MeshStandardMaterial({
          color: 0x22c55e,
          emissive: 0x22c55e,
          emissiveIntensity: 0.8
        });
        const ind = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.0014, 0.0032), indMat);
        ind.position.set(x, chassisY + 0.003, 0.026);
        this.group.add(ind);
        return ind;
      };
      this.irLedL = makeIrSensor(+0.00725);
      this.irLedR = makeIrSensor(-0.00725);

      // 11. Servo S1 & S2 visual indicator horns on rear-sides
      const makeServoHorn = (x) => {
        const pivot = new THREE.Group();
        pivot.position.set(x, chassisY + 0.005, -0.024);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.002, 0.012), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
        arm.position.set(0, 0, -0.005);
        pivot.add(arm);
        this.group.add(pivot);
        return pivot;
      };
      this.servoArm1 = makeServoHorn(+0.029);
      this.servoArm2 = makeServoHorn(-0.029);
    }

    syncFromState(physics, mbState, showUltrasonicCone) {
      // Pose (real 3D gravity, wheelies, ramps, and zero-clipping exact hull elevation when tilted/flipped)
      const pitch = physics.pitch || 0;
      const roll = physics.roll || 0;
      let liftY = 0;
      if (Math.abs(pitch) > 0.02 || Math.abs(roll) > 0.02) {
        // Compute exact lowest Y of Maqueen chassis + vertical micro:bit hull under (pitch, roll)
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        const cr = Math.cos(roll), sr = Math.sin(roll);
        // Local hull sample points: [x, y, z] (bottom wheels/chassis at y=0, top of micro:bit at y=0.074)
        const pts = [
          [-0.041, 0.000, -0.032], [0.041, 0.000, -0.032],
          [-0.041, 0.000,  0.046], [0.041, 0.000,  0.046],
          [-0.041, 0.034, -0.032], [0.041, 0.034, -0.032],
          [-0.041, 0.034,  0.046], [0.041, 0.034,  0.046],
          [-0.026, 0.074, -0.006], [0.026, 0.074, -0.006],
          [-0.026, 0.074,  0.004], [0.026, 0.074,  0.004]
        ];
        let minY = 0;
        for (let i = 0; i < pts.length; i++) {
          const lx = pts[i][0], ly = pts[i][1], lz = pts[i][2];
          // YXZ Euler (local roll Z first, then pitch X; yaw Y doesn't affect world Y):
          const y1 = lx * sr + ly * cr;
          const y2 = y1 * cp + lz * sp;
          if (y2 < minY) minY = y2;
        }
        liftY = -minY;
      }
      this.group.position.set(physics.x, (physics.y || 0) + liftY, physics.z);
      this.group.rotation.order = 'YXZ';
      this.group.rotation.set(pitch, physics.theta, roll);

      // Wheel rotation (Local +X is Left; spinning wheel forward (+Z) rotates around +X positively!)
      this.wheelL.rotation.x = physics.wheelAngleL;
      this.wheelR.rotation.x = physics.wheelAngleR;

      // Headlights
      this.headlightL.material.emissiveIntensity = physics.ledLeft ? 2.8 : 0.0;
      this.headlightL.material.color.setHex(physics.ledLeft ? 0xff4444 : 0x441111);
      this.headlightR.material.emissiveIntensity = physics.ledRight ? 2.8 : 0.0;
      this.headlightR.material.color.setHex(physics.ledRight ? 0xff4444 : 0x441111);

      // IR sensor status LEDs (0 = Black line -> bright emerald green; 1 = White -> dim amber/red)
      const setIrInd = (mesh, val) => {
        if (val === 0) {
          mesh.material.color.setHex(0x10b981);
          mesh.material.emissive.setHex(0x10b981);
          mesh.material.emissiveIntensity = 1.8;
        } else {
          mesh.material.color.setHex(0xef4444);
          mesh.material.emissive.setHex(0xef4444);
          mesh.material.emissiveIntensity = 0.35;
        }
      };
      setIrInd(this.irLedL, physics.irLeft);
      setIrInd(this.irLedR, physics.irRight);

      // NeoPixels + floor underglow halo
      let rSum = 0, gSum = 0, bSum = 0;
      for (let i = 0; i < 4; i++) {
        const rgb = physics.neopixels[i] || 0;
        const r = (rgb >> 16) & 0xff;
        const g = (rgb >> 8) & 0xff;
        const b = rgb & 0xff;
        rSum += r; gSum += g; bSum += b;
        this.neopixelMeshes[i].material.emissive.setHex(rgb);
        this.neopixelMeshes[i].material.color.setHex(rgb || 0x1e293b);
      }
      const maxChan = Math.max(rSum, gSum, bSum) / 4;
      if (maxChan > 4) {
        this.underglowHalo.material.color.setRGB(rSum / 1020, gSum / 1020, bSum / 1020);
        this.underglowHalo.material.opacity = Math.min(0.65, (maxChan / 255) * 0.7);
      } else {
        this.underglowHalo.material.opacity = 0;
      }

      // Servos
      this.servoArm1.rotation.y = ((physics.servo1 - 90) * Math.PI) / 180;
      this.servoArm2.rotation.y = ((physics.servo2 - 90) * Math.PI) / 180;

      // Ultrasonic cone visibility & dynamic scaling to hit distance
      this.ultrasonicCone.visible = !!showUltrasonicCone;
      if (showUltrasonicCone) {
        const distM = Math.min(0.45, Math.max(0.04, physics.ultrasonicCm / 100));
        const scale = distM / 0.40;
        this.ultrasonicCone.scale.set(scale, scale, scale);
        const close = physics.ultrasonicCm < 20;
        this.ultrasonicCone.material.color.setHex(close ? 0xf97316 : 0x06b6d4);
        this.ultrasonicCone.material.opacity = close ? 0.24 : 0.13;
      }

      // micro:bit 5x5 LED matrix
      if (mbState && mbState.leds) {
        for (let y = 0; y < 5; y++) {
          for (let x = 0; x < 5; x++) {
            const b = mbState.leds[y * 5 + x] / 255;
            const m = this.ledMeshes[y][x].material;
            m.emissiveIntensity = b * 3.0;
            m.color.setHex(b > 0.05 ? 0xff4d55 : 0x2c1113);
          }
        }
        // Button press animation
        for (const key of ['A', 'B', 'LOGO']) {
          const cap = this.btnMeshes[key];
          if (!cap) continue;
          const pressed = key === 'A' ? mbState.btnA : key === 'B' ? mbState.btnB : mbState.logoPressed;
          cap.position.z = cap.userData.baseZ - (pressed ? 0.0009 : 0);
        }
      }
    }
  }

  class SimulatorScene3D {
    constructor(containerEl, trackSurface, callbacks = {}) {
      this.container = containerEl;
      this.trackSurface = trackSurface;
      this.callbacks = callbacks;

      this.cameraMode = 'orbit'; // orbit | chase | top | fpv
      this.showUltrasonic = true;
      this.showTrail = true;

      // Editor state
      this.editorActive = false;
      this.editorTool = 'brush'; // brush | line | bezier | eraser | box | wall | cone | move_obs | delete_obs
      this.lineWidthMm = 18;
      this.bezierPoints = [];
      this.lineStartPoint = null;
      this.isDrawing = false;
      this.lastDrawPt = null;

      // Dragging state
      this.draggingRobotId = null;
      this.draggingObstacleId = null;
      this.selectedObstacleId = null;
      this.pressed3DButton = null;

      this.robotModels = new Map();
      this.obstacleMeshes = new Map();
      this.trailPoints = [];
      this.maxTrailPoints = 900;

      this._initThree();
      this._buildEnvironment();
      this._bindPointerEvents();
    }

    _initThree() {
      const w = this.container.clientWidth || 800;
      const h = this.container.clientHeight || 600;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x0f141c);
      this.scene.fog = new THREE.Fog(0x0f141c, 3.5, 9.5);

      this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 20);
      this.camera.position.set(0.0, 0.92, 1.05);

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.08;

      this.container.appendChild(this.renderer.domElement);

      this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
      this.controls.minDistance = 0.14;
      this.controls.maxDistance = 3.2;
      this.controls.target.set(0, 0.02, 0.12);

      this.raycaster = new THREE.Raycaster();
      this.pointerNdc = new THREE.Vector2();
      this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

      // Resize observer
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);
    }

    _buildEnvironment() {
      // Studio 3-point lighting
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.72);
      this.scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 0.92);
      keyLight.position.set(1.2, 2.2, 1.1);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 6.0;
      const d = 1.25;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      this.scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.35);
      rimLight.position.set(-1.5, 1.1, -1.2);
      this.scene.add(rimLight);

      // Studio surrounding dark table
      const table = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 14),
        new THREE.MeshStandardMaterial({ color: 0x111722, roughness: 0.9, metalness: 0.05 })
      );
      table.rotation.x = -Math.PI / 2;
      table.position.y = -0.004;
      table.receiveShadow = true;
      this.scene.add(table);

      // Physical 2.0m x 2.0m Track Floor with live CanvasTexture
      this.floorTexture = new THREE.CanvasTexture(this.trackSurface.canvas);
      this.floorTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.floorTexture.encoding = THREE.sRGBEncoding;

      const floorGeo = new THREE.PlaneGeometry(this.trackSurface.arenaSize, this.trackSurface.arenaSize);
      const floorMat = new THREE.MeshStandardMaterial({
        map: this.floorTexture,
        roughness: 0.78,
        metalness: 0.02
      });
      this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
      this.floorMesh.rotation.x = -Math.PI / 2;
      this.floorMesh.receiveShadow = true;
      this.scene.add(this.floorMesh);

      // Arena perimeter aluminum curb walls (height 3.5cm — physically detected by HC-SR04!)
      const wallMat = new THREE.MeshStandardMaterial({ color: 0x26303f, roughness: 0.45, metalness: 0.55 });
      const S = this.trackSurface.arenaSize;
      const wallH = 0.038;
      const wallT = 0.022;
      const wallDefs = [
        [0, -S / 2 - wallT / 2, S + wallT * 2, wallT],
        [0, +S / 2 + wallT / 2, S + wallT * 2, wallT],
        [-S / 2 - wallT / 2, 0, wallT, S],
        [+S / 2 + wallT / 2, 0, wallT, S]
      ];
      for (const [wx, wz, ww, wd] of wallDefs) {
        const wMesh = new THREE.Mesh(new THREE.BoxGeometry(ww, wallH, wd), wallMat);
        wMesh.position.set(wx, wallH / 2 - 0.002, wz);
        wMesh.castShadow = true;
        wMesh.receiveShadow = true;
        this.scene.add(wMesh);
      }

      // Trajectory Trail Line
      const trailGeo = new THREE.BufferGeometry();
      const positions = new Float32Array(this.maxTrailPoints * 3);
      const colors = new Float32Array(this.maxTrailPoints * 3);
      trailGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      trailGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      trailGeo.setDrawRange(0, 0);
      this.trailLine = new THREE.Line(
        trailGeo,
        new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 2 })
      );
      this.trailLine.frustumCulled = false;
      this.scene.add(this.trailLine);

      // Ultrasonic Hit Point Indicator
      this.hitMarker = new THREE.Mesh(
        new THREE.SphereGeometry(0.008, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xf97316 })
      );
      this.hitMarker.visible = false;
      this.scene.add(this.hitMarker);

      // Track Editor preview line (for straight / bezier tools)
      this.previewLineGeo = new THREE.BufferGeometry();
      this.previewLine = new THREE.Line(
        this.previewLineGeo,
        new THREE.LineBasicMaterial({ color: 0x06b6d4 })
      );
      this.previewLine.visible = false;
      this.scene.add(this.previewLine);

      this.syncObstacles();
    }

    ensureRobot(robotId, accentColor) {
      if (this.robotModels.has(robotId)) return this.robotModels.get(robotId);
      const model = new Maqueen3DModel(robotId, accentColor);
      this.scene.add(model.group);
      this.robotModels.set(robotId, model);
      return model;
    }

    removeRobot(robotId) {
      const m = this.robotModels.get(robotId);
      if (!m) return;
      this.scene.remove(m.group);
      this.robotModels.delete(robotId);
    }

    selectObstacle(obstacleId) {
      this.selectedObstacleId = obstacleId || null;
      this._updateSelectionHelper();
      if (this.callbacks.onSelectObstacle) {
        const obs = this.selectedObstacleId
          ? this.trackSurface.obstacles.find(o => o.id === this.selectedObstacleId) || null
          : null;
        this.callbacks.onSelectObstacle(obs);
      }
    }

    _updateSelectionHelper() {
      if (this._selectionHelper) {
        this.scene.remove(this._selectionHelper);
        this._selectionHelper = null;
      }
      if (!this.selectedObstacleId) return;
      const mesh = this.obstacleMeshes.get(this.selectedObstacleId);
      if (!mesh) return;
      this._selectionHelper = new THREE.BoxHelper(mesh, 0x22d3ee);
      this.scene.add(this._selectionHelper);
    }

    syncObstacles() {
      // Remove stale obstacle meshes
      const activeIds = new Set(this.trackSurface.obstacles.map(o => o.id));
      for (const [id, mesh] of this.obstacleMeshes.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(mesh);
          this.obstacleMeshes.delete(id);
          if (this.selectedObstacleId === id) {
            this.selectedObstacleId = null;
            if (this.callbacks.onSelectObstacle) this.callbacks.onSelectObstacle(null);
          }
        }
      }

      // Add or update obstacles (rebuild geometry live if dimensions/color changed in Tinkercad inspector!)
      for (const obs of this.trackSurface.obstacles) {
        const sig = `${obs.type}|${obs.w || ''}|${obs.d || ''}|${obs.h || ''}|${obs.radius || ''}|${obs.color || ''}`;
        let mesh = this.obstacleMeshes.get(obs.id);
        if (mesh && mesh.userData.sig !== sig) {
          this.scene.remove(mesh);
          this.obstacleMeshes.delete(obs.id);
          mesh = null;
        }
        if (!mesh) {
          let geo;
          if (obs.type === 'cylinder') {
            geo = new THREE.CylinderGeometry(obs.radius || 0.055, obs.radius || 0.055, obs.h || 0.11, 24);
          } else if (obs.type === 'cone') {
            geo = new THREE.ConeGeometry(obs.radius || 0.05, obs.h || 0.12, 24);
          } else if (obs.type === 'ramp') {
            const w = obs.w || 0.24;
            const hz = (obs.d || 0.34) * 0.5;
            const h = obs.h || 0.050;
            const shape = new THREE.Shape();
            shape.moveTo(-hz, 0);
            shape.lineTo(hz, 0);
            shape.lineTo(hz, h);
            shape.closePath();
            geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
            geo.translate(0, 0, -w * 0.5);
            geo.rotateY(-Math.PI / 2);
            geo.computeVertexNormals();
          } else if (obs.type === 'prism') {
            const w = obs.w || 0.24;
            const hz = (obs.d || 0.38) * 0.5;
            const h = obs.h || 0.042;
            const shape = new THREE.Shape();
            shape.moveTo(-hz, 0);
            shape.lineTo(hz, 0);
            shape.lineTo(0, h);
            shape.closePath();
            geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
            geo.translate(0, 0, -w * 0.5);
            geo.rotateY(-Math.PI / 2);
            geo.computeVertexNormals();
          } else if (obs.type === 'bridge') {
            // 3D Arch Bridge: gentle entry ramp -> flat elevated deck -> exit ramp (matching physics.js!)
            const w = obs.w || 0.24;
            const hz = (obs.d || 0.68) * 0.5;
            const deckHalf = hz * 0.36;
            const h = obs.h || 0.055;
            const deckThick = Math.min(0.014, h * 0.35);
            const shape = new THREE.Shape();
            shape.moveTo(-hz, 0);
            shape.lineTo(-deckHalf, h);
            shape.lineTo(deckHalf, h);
            shape.lineTo(hz, 0);
            shape.lineTo(hz - 0.04, 0);
            shape.lineTo(deckHalf, Math.max(0, h - deckThick));
            shape.lineTo(-deckHalf, Math.max(0, h - deckThick));
            shape.lineTo(-hz + 0.04, 0);
            shape.closePath();
            geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
            geo.translate(0, 0, -w * 0.5);
            geo.rotateY(-Math.PI / 2);
            geo.computeVertexNormals();
          } else if (obs.type === 'platform') {
            geo = new THREE.BoxGeometry(obs.w || 0.32, obs.h || 0.014, obs.d || 0.32);
          } else {
            geo = new THREE.BoxGeometry(obs.w || 0.10, obs.h || 0.10, obs.d || 0.10);
          }
          const isDrivable = (obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'bridge' || obs.type === 'platform');
          const mat = new THREE.MeshStandardMaterial({
            color: obs.color || '#ea580c',
            roughness: isDrivable ? 0.52 : 0.42,
            metalness: 0.14
          });
          mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData = { type: 'obstacle', obstacleId: obs.id, obsType: obs.type, sig };
          if (isDrivable) {
            const overlay = this._buildRoadOverlay(obs);
            if (overlay) {
              overlay.userData = { type: 'obstacle', obstacleId: obs.id, obsType: obs.type, isRoadOverlay: true };
              mesh.add(overlay);
              mesh.userData.roadOverlay = overlay;
            }
          }
          this.scene.add(mesh);
          this.obstacleMeshes.set(obs.id, mesh);
        }
        const elevY = obs.y || 0;
        const baseY = (obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'bridge')
          ? elevY
          : elevY + (obs.h || 0.10) * 0.5;
        mesh.position.set(obs.x, baseY, obs.z);
        mesh.rotation.y = obs.rot || 0;
        // Refresh remote drawingDataUrl if obstacle was updated over LAN
        if (obs.drawingDataUrl && (obs.type === 'ramp' || obs.type === 'prism' || obs.type === 'bridge' || obs.type === 'platform')) {
          this.trackSurface.getObstacleCanvas(obs);
        }
      }
      this._updateSelectionHelper();
    }

    /**
     * Build an independent top drawing surface on bridges, ramps, prisms, and platforms
     * using each object's OWN CanvasTexture (so floor drawings stay on the floor!).
     */
    _buildRoadOverlay(obs) {
      const fullW = obs.w || 0.24;
      const w = Math.max(0.04, fullW - 0.016); // keep dark grey side edges visible
      const hx = w * 0.5;
      const eps = 0.0012;
      const positions = [];
      const uvs = [];

      const fullD = obs.d || (obs.type === 'bridge' ? 0.68 : 0.34);
      const halfFullW = fullW * 0.5;
      const halfFullD = fullD * 0.5;
      const toU = (lx) => (lx + halfFullW) / fullW;
      const toV = (lz) => 1 - (lz + halfFullD) / fullD;

      const addQuad = (z0, y0, z1, y1) => {
        positions.push(
          -hx, y0 + eps, z0,
          -hx, y1 + eps, z1,
          +hx, y1 + eps, z1,
          -hx, y0 + eps, z0,
          +hx, y1 + eps, z1,
          +hx, y0 + eps, z0
        );
        uvs.push(
          toU(-hx), toV(z0),
          toU(-hx), toV(z1),
          toU(+hx), toV(z1),
          toU(-hx), toV(z0),
          toU(+hx), toV(z1),
          toU(+hx), toV(z0)
        );
      };

      if (obs.type === 'bridge') {
        const hz = fullD * 0.5;
        const deckHalf = hz * 0.36;
        const h = obs.h || 0.055;
        addQuad(-hz, 0, -deckHalf, h);
        addQuad(-deckHalf, h, +deckHalf, h);
        addQuad(+deckHalf, h, +hz, 0);
      } else if (obs.type === 'ramp') {
        const hz = fullD * 0.5;
        const h = obs.h || 0.050;
        addQuad(-hz, 0, +hz, h);
      } else if (obs.type === 'prism') {
        const hz = fullD * 0.5;
        const h = obs.h || 0.042;
        addQuad(-hz, 0, 0, h);
        addQuad(0, h, +hz, 0);
      } else if (obs.type === 'platform') {
        const hz = fullD * 0.5;
        const halfH = (obs.h || 0.014) * 0.5;
        addQuad(-hz, halfH, +hz, halfH);
      } else {
        return null;
      }

      const entry = this.trackSurface.getObstacleCanvas(obs);
      const tex = new THREE.CanvasTexture(entry.canvas);
      tex.encoding = THREE.sRGBEncoding;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.92,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.userData.obsTex = tex;
      mesh.userData.obsCanvasEntry = entry;
      return mesh;
    }

    clearTrail() {
      this.trailPoints = [];
      this.trailLine.geometry.setDrawRange(0, 0);
    }

    pushTrailPoint(x, z, speedCmS) {
      if (!this.showTrail) return;
      const last = this.trailPoints[this.trailPoints.length - 1];
      if (last) {
        const dx = x - last.x;
        const dz = z - last.z;
        if (dx * dx + dz * dz < 0.000036) return; // every ~6mm
      }
      this.trailPoints.push({ x, z, speed: speedCmS });
      if (this.trailPoints.length > this.maxTrailPoints) {
        this.trailPoints.shift();
      }
      const posAttr = this.trailLine.geometry.attributes.position;
      const colAttr = this.trailLine.geometry.attributes.color;
      for (let i = 0; i < this.trailPoints.length; i++) {
        const pt = this.trailPoints[i];
        posAttr.setXYZ(i, pt.x, 0.0022, pt.z);
        // Color ramp: slow = cyan (#06b6d4), medium = emerald (#10b981), fast = amber/orange (#f59e0b)
        const t = Math.min(1, Math.abs(pt.speed) / 26);
        const r = t < 0.5 ? 0.04 + t * 0.2 : 0.14 + (t - 0.5) * 1.68;
        const g = t < 0.5 ? 0.72 + t * 0.15 : 0.80 - (t - 0.5) * 0.35;
        const b = t < 0.5 ? 0.84 - t * 0.65 : 0.51 - (t - 0.5) * 0.9;
        colAttr.setXYZ(i, r, g, b);
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      this.trailLine.geometry.setDrawRange(0, this.trailPoints.length);
    }

    setCameraMode(mode) {
      this.cameraMode = mode;
      if (mode === 'orbit') {
        this.controls.enabled = true;
      } else if (mode === 'top') {
        this.controls.enabled = true;
        this.camera.position.set(0, 1.85, 0.01);
        this.controls.target.set(0, 0, 0);
        this.controls.update();
      } else {
        this.controls.enabled = false;
      }
    }

    setEditorMode(active, tool) {
      this.editorActive = active;
      if (tool) this.editorTool = tool;
      this.bezierPoints = [];
      this.lineStartPoint = null;
      this.previewLine.visible = false;
      if (active) {
        this.camera.position.set(0, 1.82, 0.02);
        this.controls.target.set(0, 0, 0);
        this.controls.enableRotate = false;
        this.controls.update();
      } else {
        this.controls.enableRotate = true;
      }
    }

    _getGroundPoint(event) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
        return hit;
      }
      return null;
    }

    _getDrawTarget(event) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);

      // Check drivable 3D structures first: drawing on a bridge/platform paints ONLY on that object!
      const drivableMeshes = [];
      for (const m of this.obstacleMeshes.values()) {
        const t = m.userData && m.userData.obsType;
        if (t === 'bridge' || t === 'ramp' || t === 'prism' || t === 'platform') {
          drivableMeshes.push(m);
        }
      }
      if (drivableMeshes.length) {
        const hits = this.raycaster.intersectObjects(drivableMeshes, true);
        if (hits.length) {
          let obj = hits[0].object;
          while (obj && (!obj.userData || !obj.userData.obstacleId)) obj = obj.parent;
          const obsId = obj && obj.userData ? obj.userData.obstacleId : null;
          const obs = obsId ? this.trackSurface.obstacles.find(o => o.id === obsId) : null;
          if (obs) return { pt: hits[0].point, obs };
        }
      }

      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
        return { pt: hit, obs: null };
      }
      return null;
    }

    _bindPointerEvents() {
      const dom = this.renderer.domElement;

      dom.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const rect = dom.getBoundingClientRect();
        this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);

        // Track editor mode takes precedence
        if (this.editorActive) {
          const isDrawTool = (this.editorTool === 'brush' || this.editorTool === 'eraser' || this.editorTool === 'line' || this.editorTool === 'bezier');
          const target = isDrawTool ? this._getDrawTarget(e) : null;
          const pt = target ? target.pt : this._getGroundPoint(e);
          if (!pt) return;
          if (this.editorTool === 'brush' || this.editorTool === 'eraser') {
            this.isDrawing = true;
            this._drawnObsIds = new Set();
            this._drewOnFloor = false;
            this.lastDrawPt = { x: pt.x, z: pt.z };
            if (target && target.obs) {
              this.trackSurface.drawOnObstacleSegment(target.obs, pt.x, pt.z, pt.x + 0.0005, pt.z + 0.0005, this.lineWidthMm, this.editorTool === 'eraser');
              this._drawnObsIds.add(target.obs.id);
            } else {
              this.trackSurface.drawWorldBrushSegment(pt.x, pt.z, pt.x + 0.0005, pt.z + 0.0005, this.lineWidthMm, this.editorTool === 'eraser');
              this._drewOnFloor = true;
            }
            this.controls.enabled = false;
          } else if (this.editorTool === 'line') {
            if (!this.lineStartPoint) {
              this.lineStartPoint = { x: pt.x, z: pt.z, obs: target ? target.obs : null };
            } else {
              const targetObs = (target && target.obs) || this.lineStartPoint.obs;
              if (targetObs) {
                this.trackSurface.drawOnObstacleSegment(targetObs, this.lineStartPoint.x, this.lineStartPoint.z, pt.x, pt.z, this.lineWidthMm, false);
                this.trackSurface.finalizeObstacleDrawing(targetObs);
                if (this.trackSurface.onChangeCallback) this.trackSurface.onChangeCallback('obstacles');
              } else {
                this.trackSurface.drawWorldBrushSegment(this.lineStartPoint.x, this.lineStartPoint.z, pt.x, pt.z, this.lineWidthMm, false);
                if (this.trackSurface.onChangeCallback) this.trackSurface.onChangeCallback('floor');
              }
              this.lineStartPoint = null;
              this.previewLine.visible = false;
            }
          } else if (this.editorTool === 'bezier') {
            this.bezierPoints.push({ x: pt.x, z: pt.z });
            if (this.bezierPoints.length === 3) {
              this.trackSurface.drawWorldBezier(this.bezierPoints[0], this.bezierPoints[1], this.bezierPoints[2], this.lineWidthMm);
              if (this.trackSurface.onChangeCallback) this.trackSurface.onChangeCallback('floor');
              this.bezierPoints = [];
              this.previewLine.visible = false;
            }
          } else if (this.editorTool === 'box' || this.editorTool === 'wall' || this.editorTool === 'cone' || this.editorTool === 'ramp' || this.editorTool === 'prism' || this.editorTool === 'bridge' || this.editorTool === 'platform') {
            const added = this.trackSurface.addObstacle(this.editorTool, pt.x, pt.z);
            this.syncObstacles();
            this.selectObstacle(added.id);
            if (global.MicrobitAudio && global.MicrobitAudio.playClick) global.MicrobitAudio.playClick();
          } else if (this.editorTool === 'move_obs' || this.editorTool === 'delete_obs') {
            const obsHits = this.raycaster.intersectObjects(Array.from(this.obstacleMeshes.values()), true);
            if (obsHits.length) {
              let obj = obsHits[0].object;
              while (obj && (!obj.userData || !obj.userData.obstacleId)) obj = obj.parent;
              const id = obj && obj.userData ? obj.userData.obstacleId : null;
              if (!id) return;
              if (this.editorTool === 'delete_obs') {
                this.trackSurface.removeObstacle(id);
                this.syncObstacles();
              } else {
                this.draggingObstacleId = id;
                this._dragStartClientY = e.clientY;
                const found = this.trackSurface.obstacles.find(o => o.id === id);
                this._dragStartObsY = found ? (found.y || 0) : 0;
                this.selectObstacle(id);
                this.controls.enabled = false;
              }
            } else if (this.editorTool === 'move_obs') {
              this.selectObstacle(null);
            }
          }
          return;
        }

        // 1. Check clickable micro:bit buttons in 3D first!
        const allButtons = [];
        for (const m of this.robotModels.values()) allButtons.push(...m.interactables);
        const btnHits = this.raycaster.intersectObjects(allButtons, false);
        if (btnHits.length) {
          const ud = btnHits[0].object.userData;
          this.pressed3DButton = ud;
          this.controls.enabled = false;
          if (this.callbacks.onMicrobitButton) {
            this.callbacks.onMicrobitButton(ud.robotId, ud.button, true);
          }
          return;
        }

        // 2. Check robot body drag (reposition / Shift+drag rotate)
        const robotRoots = Array.from(this.robotModels.values()).map(m => m.group);
        const robotHits = this.raycaster.intersectObjects(robotRoots, true);
        if (robotHits.length) {
          let obj = robotHits[0].object;
          while (obj && (!obj.userData || obj.userData.type !== 'robot')) obj = obj.parent;
          if (obj && obj.userData.robotId) {
            this.draggingRobotId = obj.userData.robotId;
            this.controls.enabled = false;
            dom.style.cursor = 'grabbing';
            return;
          }
        }
      });

      dom.addEventListener('pointermove', (e) => {
        if (this.editorActive) {
          if (this.isDrawing && this.lastDrawPt) {
            const target = this._getDrawTarget(e);
            if (!target) return;
            const pt = target.pt;
            if (target.obs) {
              this.trackSurface.drawOnObstacleSegment(target.obs, this.lastDrawPt.x, this.lastDrawPt.z, pt.x, pt.z, this.lineWidthMm, this.editorTool === 'eraser');
              if (this._drawnObsIds) this._drawnObsIds.add(target.obs.id);
            } else {
              this.trackSurface.drawWorldBrushSegment(this.lastDrawPt.x, this.lastDrawPt.z, pt.x, pt.z, this.lineWidthMm, this.editorTool === 'eraser');
              this._drewOnFloor = true;
            }
            this.lastDrawPt = { x: pt.x, z: pt.z };
            return;
          }
          const pt = this._getGroundPoint(e);
          if (!pt) return;
          if (this.editorTool === 'line' && this.lineStartPoint) {
            this._updatePreviewLine([this.lineStartPoint, { x: pt.x, z: pt.z }]);
          } else if (this.editorTool === 'bezier' && this.bezierPoints.length > 0) {
            const pts = [...this.bezierPoints, { x: pt.x, z: pt.z }];
            this._updatePreviewLine(pts);
          } else if (this.draggingObstacleId) {
            const obs = this.trackSurface.obstacles.find(o => o.id === this.draggingObstacleId);
            if (obs) {
              if (e.altKey) {
                const dyPx = (this._dragStartClientY || e.clientY) - e.clientY;
                obs.y = Math.max(0, Math.min(0.28, Math.round(((this._dragStartObsY || 0) + dyPx * 0.0012) * 200) / 200));
              } else if (e.shiftKey) {
                obs.rot = Math.atan2(pt.x - obs.x, pt.z - obs.z);
              } else {
                obs.x = Math.max(-0.92, Math.min(0.92, pt.x));
                obs.z = Math.max(-0.92, Math.min(0.92, pt.z));
              }
              this.syncObstacles();
              if (this.callbacks.onSelectObstacle) this.callbacks.onSelectObstacle(obs);
              if (this.callbacks.onObstacleLiveEdit) this.callbacks.onObstacleLiveEdit();
            }
          }
          return;
        }

        if (this.draggingRobotId) {
          const pt = this._getGroundPoint(e);
          if (pt && this.callbacks.onDragRobot) {
            this.callbacks.onDragRobot(this.draggingRobotId, pt.x, pt.z, e.shiftKey);
          }
          return;
        }

        // Hover cursor feedback over 3D buttons
        const rect = dom.getBoundingClientRect();
        this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        const allButtons = [];
        for (const m of this.robotModels.values()) allButtons.push(...m.interactables);
        const btnHits = this.raycaster.intersectObjects(allButtons, false);
        if (btnHits.length) {
          dom.style.cursor = 'pointer';
          dom.title = btnHits[0].object.userData.label || '';
        } else {
          dom.style.cursor = '';
          dom.title = '';
        }
      });

      const endInteraction = () => {
        if (this.pressed3DButton) {
          const ud = this.pressed3DButton;
          this.pressed3DButton = null;
          if (this.callbacks.onMicrobitButton) {
            this.callbacks.onMicrobitButton(ud.robotId, ud.button, false);
          }
        }
        if (this.draggingRobotId) {
          this.draggingRobotId = null;
          dom.style.cursor = '';
        }
        const wasObsDrag = !!this.draggingObstacleId;
        const wasDrawing = !!this.isDrawing;
        this.draggingObstacleId = null;
        this.isDrawing = false;

        if (wasDrawing && this._drawnObsIds && this._drawnObsIds.size > 0) {
          for (const oid of this._drawnObsIds) {
            const o = this.trackSurface.obstacles.find(x => x.id === oid);
            if (o) this.trackSurface.finalizeObstacleDrawing(o);
          }
          if (this.trackSurface.onChangeCallback) this.trackSurface.onChangeCallback('obstacles');
        }
        if (wasDrawing && this._drewOnFloor && this.trackSurface.onChangeCallback) {
          this.trackSurface.onChangeCallback('floor');
        }
        if (wasObsDrag && this.trackSurface.onChangeCallback) {
          this.trackSurface.onChangeCallback('obstacles');
        }
        this._drawnObsIds = null;
        this._drewOnFloor = false;
        this.lastDrawPt = null;
        if (this.cameraMode === 'orbit' || this.cameraMode === 'top') {
          this.controls.enabled = true;
        }
      };

      window.addEventListener('pointerup', endInteraction);

      // Rotate robot while dragging using mouse wheel
      dom.addEventListener('wheel', (e) => {
        if (this.draggingRobotId && this.callbacks.onRotateRobot) {
          e.preventDefault();
          this.callbacks.onRotateRobot(this.draggingRobotId, e.deltaY > 0 ? -0.15 : 0.15);
        }
      }, { passive: false });
    }

    _updatePreviewLine(pts) {
      const verts = [];
      for (const p of pts) verts.push(p.x, 0.005, p.z);
      this.previewLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      this.previewLine.visible = true;
    }

    resize() {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (!w || !h) return;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    render(primaryPhysics, allRobots) {
      if (this.trackSurface.dirty) {
        this.floorTexture.needsUpdate = true;
        this.trackSurface.dirty = false;
      }
      // Refresh any per-obstacle drawing textures (local brush or remote LAN sync!)
      for (const m of this.obstacleMeshes.values()) {
        const ov = m.userData && m.userData.roadOverlay;
        if (ov && ov.userData && ov.userData.obsCanvasEntry && ov.userData.obsCanvasEntry.dirty) {
          ov.userData.obsTex.needsUpdate = true;
          ov.userData.obsCanvasEntry.dirty = false;
        }
      }

      // Sync each robot model
      for (const r of allRobots) {
        const model = this.ensureRobot(r.id, r.accentColor);
        model.syncFromState(r.physics, r.mbState, this.showUltrasonic);
      }

      // Update ultrasonic hit dot & trail for primary robot
      if (primaryPhysics) {
        this.trailLine.visible = this.showTrail;
        if (this.showUltrasonic && primaryPhysics.ultrasonicHitPoint) {
          this.hitMarker.visible = true;
          this.hitMarker.position.set(primaryPhysics.ultrasonicHitPoint.x, 0.032, primaryPhysics.ultrasonicHitPoint.z);
        } else {
          this.hitMarker.visible = false;
        }

        // Camera follow modes
        if (!this.editorActive) {
          if (this.cameraMode === 'chase') {
            const s = Math.sin(primaryPhysics.theta);
            const c = Math.cos(primaryPhysics.theta);
            const desiredPos = new THREE.Vector3(primaryPhysics.x - s * 0.34, 0.24, primaryPhysics.z - c * 0.34);
            const lookTarget = new THREE.Vector3(primaryPhysics.x + s * 0.14, 0.03, primaryPhysics.z + c * 0.14);
            this.camera.position.lerp(desiredPos, 0.12);
            this.camera.lookAt(lookTarget);
          } else if (this.cameraMode === 'fpv') {
            const s = Math.sin(primaryPhysics.theta);
            const c = Math.cos(primaryPhysics.theta);
            this.camera.position.set(primaryPhysics.x + s * 0.045, 0.052, primaryPhysics.z + c * 0.045);
            this.camera.lookAt(primaryPhysics.x + s * 0.45, 0.032, primaryPhysics.z + c * 0.45);
          } else {
            this.controls.update();
          }
        } else {
          this.controls.update();
        }
      }

      this.renderer.render(this.scene, this.camera);
    }
  }

  global.SimulatorScene3D = SimulatorScene3D;
})(window);
