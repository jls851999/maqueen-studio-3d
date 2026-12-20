/**
 * Pre-loaded MakeCode-Compatible Example Presets (TypeScript & Python)
 * All presets use 100% genuine MakeCode APIs (DFRobot/pxt-maqueen, radio, neopixel, pins, music)
 * so they flash directly onto real BBC micro:bit V2 + Maqueen Lite V4.2 + Gamepad V4.0!
 */
(function (global) {
  'use strict';

  const PRESETS = {
    line_follower: {
      id: 'line_follower',
      title: '1. Suivi de ligne intelligent (Maqueen)',
      description: 'Suit la ligne noire avec mémoire de dernière direction, phares directionnels et LEDs RGB.',
      recommendedTrack: 'official',
      boards: {
        maqueen: {
          name: 'Maqueen #1 (Suiveur)',
          ts: `// Preset 1 : Suivi de ligne intelligent (DFRobot Maqueen Lite V4.2)
// Polarité matérielle officielle : 0 = Ligne noire, 1 = Sol blanc
let strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
let lastDir = 0 // -1 = gauche, 1 = droite
let baseSpeed = 135
let turnFast = 155
let turnSlow = 32

basic.showIcon(IconNames.ArrowNorth)
strip.showColor(neopixel.colors(NeoPixelColors.Green))
serial.writeLine("Maqueen Suiveur de ligne pret!")

basic.forever(function () {
    let L = maqueen.readPatrol(maqueen.Patrol.PatrolLeft)
    let R = maqueen.readPatrol(maqueen.Patrol.PatrolRight)

    if (L == 0 && R == 0) {
        // Les 2 capteurs sur la ligne noire -> Tout droit
        maqueen.motorRun(maqueen.Motors.All, maqueen.Dir.CW, baseSpeed)
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
        strip.showColor(neopixel.colors(NeoPixelColors.Green))
    } else if (L == 0 && R == 1) {
        // Ligne sous capteur gauche -> Virage à gauche
        lastDir = -1
        maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CW, turnSlow)
        maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CW, turnFast)
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOff)
        strip.showColor(neopixel.colors(NeoPixelColors.Blue))
    } else if (L == 1 && R == 0) {
        // Ligne sous capteur droit -> Virage à droite
        lastDir = 1
        maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CW, turnFast)
        maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CW, turnSlow)
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOff)
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
        strip.showColor(neopixel.colors(NeoPixelColors.Orange))
    } else {
        // Ligne perdue (1, 1) -> Recherche selon dernière direction connue
        strip.showColor(neopixel.colors(NeoPixelColors.Red))
        if (lastDir <= 0) {
            maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CCW, 95)
            maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CW, 130)
        } else {
            maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CW, 130)
            maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CCW, 95)
        }
    }
})

// Bouton A : Mode Turbo (255 PWM -> tester l'inertie en virage!)
input.onButtonPressed(Button.A, function () {
    baseSpeed = 245
    turnFast = 255
    turnSlow = 40
    basic.showString("T")
    serial.writeLine("Mode TURBO (PWM 245)")
})

// Bouton B : Mode Précision (125 PWM)
input.onButtonPressed(Button.B, function () {
    baseSpeed = 125
    turnFast = 145
    turnSlow = 28
    basic.showIcon(IconNames.ArrowNorth)
    serial.writeLine("Mode PRECISION (PWM 125)")
})
`,
          py: `# Preset 1 : Suivi de ligne intelligent (Python MakeCode)
strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
last_dir = 0
base_speed = 135

basic.show_icon(IconNames.ArrowNorth)
strip.show_color(NeoPixelColors.Green)

def on_forever():
    global last_dir
    l = maqueen.read_patrol(maqueen.Patrol.PatrolLeft)
    r = maqueen.read_patrol(maqueen.Patrol.PatrolRight)
    if l == 0 and r == 0:
        maqueen.motor_run(maqueen.Motors.All, maqueen.Dir.CW, base_speed)
        maqueen.write_led(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
        maqueen.write_led(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
        strip.show_color(NeoPixelColors.Green)
    elif l == 0 and r == 1:
        last_dir = -1
        maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CW, 32)
        maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CW, 155)
        strip.show_color(NeoPixelColors.Blue)
    elif l == 1 and r == 0:
        last_dir = 1
        maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CW, 155)
        maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CW, 32)
        strip.show_color(NeoPixelColors.Orange)
    else:
        strip.show_color(NeoPixelColors.Red)
        if last_dir <= 0:
            maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CCW, 95)
            maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CW, 130)
        else:
            maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CW, 130)
            maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CCW, 95)

basic.forever(on_forever)
`
        },
        gamepad: {
          name: 'Gamepad #2 (Moniteur)',
          ts: `// Micro:bit #2 en veille (utilisez le Preset 2 pour le pilotage Radio!)
radio.setGroup(1)
basic.showIcon(IconNames.SmallDiamond)

input.onButtonPressed(Button.A, function () {
    basic.showString("A")
})
input.onButtonPressed(Button.B, function () {
    basic.showString("B")
})
`,
          py: `radio.set_group(1)
basic.show_icon(IconNames.SmallDiamond)
`
        }
      }
    },

    radio_rc: {
      id: 'radio_rc',
      title: '2. Duo Radio Télécommande + Maqueen',
      description: 'Le micro:bit #2 lit le joystick + 4 boutons colorés + gâchettes et pilote le Maqueen #1 en radio (Groupe 1).',
      recommendedTrack: 'official',
      boards: {
        maqueen: {
          name: 'Maqueen #1 (Récepteur Radio)',
          ts: `// Preset 2 (Voiture Maqueen) : Pilotage proportionnel Radio Groupe 1
radio.setGroup(1)
let strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
let throttle = 0
let steer = 0
let lightsOn = false

basic.showIcon(IconNames.Happy)
strip.showColor(neopixel.colors(NeoPixelColors.Blue))
serial.writeLine("Maqueen Radio RX Pret (Groupe 1)")

function applyDrive() {
    let left = Math.constrain(throttle + steer, -255, 255)
    let right = Math.constrain(throttle - steer, -255, 255)

    if (Math.abs(left) < 25) {
        maqueen.motorStop(maqueen.Motors.M1)
    } else if (left > 0) {
        maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CW, left)
    } else {
        maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CCW, Math.abs(left))
    }

    if (Math.abs(right) < 25) {
        maqueen.motorStop(maqueen.Motors.M2)
    } else if (right > 0) {
        maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CW, right)
    } else {
        maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CCW, Math.abs(right))
    }
}

radio.onReceivedValue(function (name, value) {
    if (name == "Y") {
        throttle = value
        applyDrive()
    } else if (name == "X") {
        steer = value
        applyDrive()
    } else if (name == "BTN") {
        if (value == 1) {
            // Rouge (C/P13) -> LEDs Rouge + Frein d'urgence
            throttle = 0
            steer = 0
            maqueen.motorStop(maqueen.Motors.All)
            strip.showColor(neopixel.colors(NeoPixelColors.Red))
            basic.showIcon(IconNames.No)
        } else if (value == 2) {
            // Vert (D/P14) -> LEDs Vertes + Klaxon joyeux
            strip.showColor(neopixel.colors(NeoPixelColors.Green))
            music.playTone(Note.E5, 110)
            basic.showIcon(IconNames.Yes)
        } else if (value == 3) {
            // Bleu (E/P15) -> Mode Arc-en-ciel NeoPixel
            strip.showRainbow(1, 360)
            basic.showIcon(IconNames.Fabulous)
        } else if (value == 4) {
            // Jaune (F/P16) -> Phares ON/OFF
            lightsOn = !lightsOn
            let st = lightsOn ? maqueen.LEDswitch.turnOn : maqueen.LEDswitch.turnOff
            maqueen.writeLED(maqueen.LED.LEDLeft, st)
            maqueen.writeLED(maqueen.LED.LEDRight, st)
            strip.showColor(lightsOn ? neopixel.colors(NeoPixelColors.Yellow) : neopixel.colors(NeoPixelColors.Blue))
        } else if (value == 5) {
            // Gâchette L (A) -> Klaxon grave
            music.playTone(330, 140)
            maqueen.servoRun(maqueen.Servos.S1, 30)
        } else if (value == 6) {
            // Gâchette R (B) -> Klaxon aigu
            music.playTone(659, 140)
            maqueen.servoRun(maqueen.Servos.S1, 150)
        }
    }
})
`,
          py: `# Preset 2 (Voiture Maqueen) : Récepteur Radio Groupe 1
radio.set_group(1)
strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
throttle = 0
steer = 0
basic.show_icon(IconNames.Happy)
strip.show_color(NeoPixelColors.Blue)

def on_received_value(name, value):
    global throttle, steer
    if name == "Y":
        throttle = value
    elif name == "X":
        steer = value
    elif name == "BTN":
        if value == 1:
            strip.show_color(NeoPixelColors.Red)
            maqueen.motor_stop(maqueen.Motors.All)
        elif value == 2:
            strip.show_color(NeoPixelColors.Green)
            music.play_tone(659, 100)
        elif value == 3:
            strip.show_rainbow(1, 360)
        elif value == 4:
            maqueen.write_led(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
            maqueen.write_led(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
    left = Math.constrain(throttle + steer, -255, 255)
    right = Math.constrain(throttle - steer, -255, 255)
    if Math.abs(left) < 25:
        maqueen.motor_stop(maqueen.Motors.M1)
    elif left > 0:
        maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CW, left)
    else:
        maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CCW, Math.abs(left))
    if Math.abs(right) < 25:
        maqueen.motor_stop(maqueen.Motors.M2)
    elif right > 0:
        maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CW, right)
    else:
        maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CCW, Math.abs(right))

radio.on_received_value(on_received_value)
`
        },
        gamepad: {
          name: 'Gamepad #2 (Émetteur Radio)',
          ts: `// Preset 2 (Télécommande DFR0536 V4.0) : Émetteur Radio Groupe 1
// Joystick X=P1, Y=P2, Z=P8 | Rouge=P13, Vert=P14, Bleu=P15, Jaune=P16 | L=A, R=B
radio.setGroup(1)
radio.setTransmitPower(7)
basic.showIcon(IconNames.Target)
serial.writeLine("Gamepad TX Pret (Groupe 1)")

let lastY = 0
let lastX = 0
let lastBtn = 0

basic.forever(function () {
    let rawX = pins.analogReadPin(AnalogPin.P1)
    let rawY = pins.analogReadPin(AnalogPin.P2)

    // Zone morte au centre du joystick (465..560)
    let yCmd = 0
    if (Math.abs(rawY - 512) > 48) {
        yCmd = Math.round(Math.map(rawY, 0, 1023, -240, 240))
    }
    let xCmd = 0
    if (Math.abs(rawX - 512) > 48) {
        xCmd = Math.round(Math.map(rawX, 0, 1023, -180, 180))
    }

    // N'émettre que si changement significatif (évite la saturation radio)
    if (Math.abs(yCmd - lastY) >= 8 || (yCmd == 0 && lastY != 0)) {
        lastY = yCmd
        radio.sendValue("Y", yCmd)
        if (yCmd > 40) basic.showIcon(IconNames.ArrowNorth)
        else if (yCmd < -40) basic.showIcon(IconNames.ArrowSouth)
        else if (Math.abs(xCmd) <= 40) basic.showIcon(IconNames.Target)
    }

    if (Math.abs(xCmd - lastX) >= 8 || (xCmd == 0 && lastX != 0)) {
        lastX = xCmd
        radio.sendValue("X", xCmd)
        if (xCmd > 50) basic.showIcon(IconNames.ArrowEast)
        else if (xCmd < -50) basic.showIcon(IconNames.ArrowWest)
    }

    // Lecture des 4 boutons colorés + gâchettes L/R (actif bas = 0)
    let curBtn = 0
    if (pins.digitalReadPin(DigitalPin.P13) == 0) curBtn = 1      // Rouge
    else if (pins.digitalReadPin(DigitalPin.P14) == 0) curBtn = 2 // Vert
    else if (pins.digitalReadPin(DigitalPin.P15) == 0) curBtn = 3 // Bleu
    else if (pins.digitalReadPin(DigitalPin.P16) == 0) curBtn = 4 // Jaune
    else if (input.buttonIsPressed(Button.A)) curBtn = 5          // Gâchette L
    else if (input.buttonIsPressed(Button.B)) curBtn = 6          // Gâchette R

    if (curBtn != 0 && curBtn != lastBtn) {
        radio.sendValue("BTN", curBtn)
        gamePad.vibratorMotor(gamePad.Vibrator.V1)
        basic.pause(70)
        gamePad.vibratorMotor(gamePad.Vibrator.V0)
    }
    lastBtn = curBtn
    basic.pause(35)
})
`,
          py: `# Preset 2 (Télécommande DFR0536 V4.0) : Émetteur Radio Groupe 1
radio.set_group(1)
basic.show_icon(IconNames.Target)
last_y = 0
last_x = 0
last_btn = 0

def on_forever():
    global last_y, last_x, last_btn
    rx = pins.analog_read_pin(AnalogPin.P1)
    ry = pins.analog_read_pin(AnalogPin.P2)
    y_cmd = 0
    if abs(ry - 512) > 48:
        y_cmd = Math.round(Math.map(ry, 0, 1023, -240, 240))
    x_cmd = 0
    if abs(rx - 512) > 48:
        x_cmd = Math.round(Math.map(rx, 0, 1023, -180, 180))
    if abs(y_cmd - last_y) >= 8 or (y_cmd == 0 and last_y != 0):
        last_y = y_cmd
        radio.send_value("Y", y_cmd)
    if abs(x_cmd - last_x) >= 8 or (x_cmd == 0 and last_x != 0):
        last_x = x_cmd
        radio.send_value("X", x_cmd)
    cur_btn = 0
    if pins.digital_read_pin(DigitalPin.P13) == 0:
        cur_btn = 1
    elif pins.digital_read_pin(DigitalPin.P14) == 0:
        cur_btn = 2
    elif pins.digital_read_pin(DigitalPin.P15) == 0:
        cur_btn = 3
    elif pins.digital_read_pin(DigitalPin.P16) == 0:
        cur_btn = 4
    if cur_btn != 0 and cur_btn != last_btn:
        radio.send_value("BTN", cur_btn)
    last_btn = cur_btn
    basic.pause(35)

basic.forever(on_forever)
`
        }
      }
    },

    obstacle_avoid: {
      id: 'obstacle_avoid',
      title: '3. Évitement d\'obstacles autonome (Ultrasons HC-SR04)',
      description: 'Détecte les obstacles 3D avec le cône ultrason HC-SR04, recule, bipe et pivote pour contourner.',
      recommendedTrack: 'obstacles',
      boards: {
        maqueen: {
          name: 'Maqueen #1 (Ultrasons)',
          ts: `// Preset 3 : Évitement d'obstacles autonome (HC-SR04)
let strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
let turnChoice = 0

basic.showIcon(IconNames.Ghost)
strip.showColor(neopixel.colors(NeoPixelColors.Green))
serial.writeLine("Maqueen Evitement Obstacles HC-SR04 demarre!")

basic.forever(function () {
    let dist = maqueen.Ultrasonic(PingUnit.Centimeters)

    if (dist > 0 && dist < 18) {
        // Obstacle détecté à moins de 18 cm !
        serial.writeValue("Obstacle_cm", dist)
        maqueen.motorStop(maqueen.Motors.All)
        strip.showColor(neopixel.colors(NeoPixelColors.Red))
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
        basic.showIcon(IconNames.Surprised)
        music.playTone(587, 90)

        // Recul court
        maqueen.motorRun(maqueen.Motors.All, maqueen.Dir.CCW, 130)
        basic.pause(280)

        // Pivot à gauche ou à droite
        strip.showColor(neopixel.colors(NeoPixelColors.Orange))
        turnChoice = randint(0, 1)
        if (turnChoice == 0) {
            maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CCW, 135)
            maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CW, 135)
            basic.showIcon(IconNames.ArrowWest)
        } else {
            maqueen.motorRun(maqueen.Motors.M1, maqueen.Dir.CW, 135)
            maqueen.motorRun(maqueen.Motors.M2, maqueen.Dir.CCW, 135)
            basic.showIcon(IconNames.ArrowEast)
        }
        basic.pause(420)
        maqueen.motorStop(maqueen.Motors.All)
        basic.pause(60)
    } else {
        // Voie libre -> Avance
        maqueen.motorRun(maqueen.Motors.All, maqueen.Dir.CW, 155)
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOff)
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOff)
        strip.showColor(neopixel.colors(NeoPixelColors.Green))
        basic.showIcon(IconNames.ArrowNorth)
    }
})
`,
          py: `# Preset 3 : Évitement d'obstacles HC-SR04 (Python)
strip = neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)
basic.show_icon(IconNames.Ghost)

def on_forever():
    dist = maqueen.ultrasonic(PingUnit.Centimeters)
    if dist > 0 and dist < 18:
        serial.write_value("Obstacle_cm", dist)
        maqueen.motor_stop(maqueen.Motors.All)
        strip.show_color(NeoPixelColors.Red)
        music.play_tone(587, 90)
        maqueen.motor_run(maqueen.Motors.All, maqueen.Dir.CCW, 130)
        basic.pause(280)
        maqueen.motor_run(maqueen.Motors.M1, maqueen.Dir.CW, 135)
        maqueen.motor_run(maqueen.Motors.M2, maqueen.Dir.CCW, 135)
        basic.pause(420)
    else:
        maqueen.motor_run(maqueen.Motors.All, maqueen.Dir.CW, 155)
        strip.show_color(NeoPixelColors.Green)

basic.forever(on_forever)
`
        },
        gamepad: {
          name: 'Gamepad #2 (Libre)',
          ts: `radio.setGroup(1)
basic.showIcon(IconNames.SmallHeart)
`,
          py: `radio.set_group(1)
basic.show_icon(IconNames.SmallHeart)
`
        }
      }
    }
  };

  global.SIM_PRESETS = PRESETS;
})(window);
