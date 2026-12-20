# Spécifications Techniques & Calibrage Physique — Simulateur 3D micro:bit / DFRobot Maqueen Lite V4.2 / Gamepad

Ce document synthétise les recherches techniques officielles effectuées en Phase 1 avant le développement du simulateur.

---

## 1. Microsoft MakeCode for micro:bit (Architecture d'intégration & Format `.hex`)

### 1.1 Intégration IDE MakeCode (`controller=1` & API `postMessage`)
Source : `microsoft/pxt` (`pxteditor/editorcontroller.ts`, `webapp/public/controller.html`).

- **URL d'intégration** : `https://makecode.microbit.org/?controller=1&ws=mem&nocookiebanner=1`
  - `controller=1` active le mode contrôleur hôte (`pxt.shell.isControllerMode()`).
  - `ws=mem` évite les collisions IndexedDB lorsque plusieurs instances MakeCode sont ouvertes simultanément dans la même page.
- **Cycle de vie & Messages Hôte ↔ Éditeur** :
  - **Éditeur → Hôte (`type: "pxthost"`)** :
    - `action: "workspacesync"` : l'éditeur demande la liste initiale des projets. L'hôte répond avec le même objet complété de `msg.projects = [{ text: { "main.ts": ..., "main.blocks": ..., "pxt.json": ..., "README.md": ... } }]`.
    - `action: "workspacesave"` : déclenché automatiquement à chaque modification (Blocs, JS ou Python). Contient `msg.project.text["main.ts"]`, `msg.project.text["main.blocks"]`, `msg.project.text["main.py"]`, `msg.project.text["pxt.json"]`. **C'est ce hook qui alimente le Pont d'Exécution local temps réel !**
    - `action: "editorcontentloaded"` : signale que l'IDE est prêt à recevoir des commandes `pxteditor`.
    - `action: "simevent"` (`subtype: "started" | "stopped"`) : événements du simulateur interne MakeCode.
    - `msg.download` : contient le binaire `.hex` compilé par MakeCode lors d'un téléchargement / `compile`.
  - **Hôte → Éditeur (`type: "pxteditor"`)** :
    - `action: "importproject"` (avec `project: { text: { ... } }`) : charge un projet complet (y compris ses dépendances `pxt.json` comme `DFRobot/pxt-maqueen`).
    - `action: "switchblocks"` / `"switchjavascript"` / `"switchpython"` : bascule d'éditeur.
    - `action: "saveproject"` / `"compile"` : force la sauvegarde ou la compilation `.hex`.
    - `action: "showextensions"` : ouvre la galerie d'extensions MakeCode.
    - `type: "importfile"` (avec `filename` et `parts: [hexText]`) : importe directement un fichier `.hex` dans l'IDE MakeCode.

### 1.2 Structure officielle des fichiers Universal Hex (`.hex`) MakeCode
Sources : `tech.microbit.org/firmware/spec-universal-hex/`, `microsoft/pxt/docs/source-embedding.md`, `maehw/microbit-pxt-code-extractor`.

- **Format Intel HEX / Universal HEX** :
  - Enregistrements standard `0x00` (Data), `0x01` (EOF), `0x04` (Extended Linear Address).
  - Enregistrements Universal Hex (micro:bit V1 `0x9900` & V2 `0x9903`) : `0x0A` (Block Start), `0x0B` (Block End), `0x0C` (Padded Data), **`0x0D` (Custom Data — contenant le binaire et le source embarqué PXT)**, `0x0E` (Other Data).
- **Source Embedding PXT (Magic Header 16 octets, aligné sur 16 octets)** :
  - Offset `0` (8 octets) : Magic `41 14 0E 2F B8 2F A2 BB`
  - Offset `8` (2 octets, uint16 LE) : `jsonHeaderLength` (longueur de l'en-tête JSON UTF-8 non compressé)
  - Offset `10` (4 octets, uint32 LE) : `textLength` (longueur des données projet, compressées en LZMA ou brutes)
  - Offset `14` (2 octets) : Reserved (`0x0000`)
  - **JSON Header** : `{ "compression": "LZMA" | "", "headerSize": <n>, "textSize": <m>, "name": "...", "pxtTarget": "microbit" }`
  - **Payload décompressé** : Les `headerSize` premiers caractères forment le header JSON étendu ; le reste est un objet JSON `{ "main.ts": "...", "main.blocks": "...", "main.py": "...", "pxt.json": "..." }`.
- **Stratégie d'import/export `.hex`** :
  - **Import `.hex`** : Le simulateur décode les enregistrements `0x00` et `0x0D`, repère le magic `41140E2FB82FA2BB`, décompresse le payload LZMA (ou texte brut) en JS pur (décodeur LZMA embarqué) pour extraire `main.ts` / `main.py` / `pxt.json`, **et** transmet le fichier complet à l'iframe MakeCode (`type: "importfile"`).
  - **Export `.hex`** : Lorsque MakeCode est actif, déclenche la vraie compilation ARM (Universal Hex flashable V1/V2) via `compile` / bouton Télécharger de MakeCode ; en mode hors-ligne/autonome, génère également un fichier `.hex` PXT valide embarquant le source (magique `41140E2FB82FA2BB` + en-tête JSON + enregistrements Intel HEX `0x0D`) réimportable directement dans `makecode.microbit.org` pour flasher la carte réelle.

---

## 2. Extensions MakeCode Officielles (Signatures & Brochages Exactes)

### 2.1 `DFRobot/pxt-maqueen` (`maqueen.ts` — Maqueen Lite V4.x)
Source : `github.com/DFRobot/pxt-maqueen/blob/master/maqueen.ts` (adresse I2C `0x10`).

| Élément | Valeur / Signature exacte | Matériel / Polarité |
| :--- | :--- | :--- |
| `maqueen.Motors` | `M1 = 0` (Gauche), `M2 = 1` (Droite), `All = 2` | I2C `0x10`, registres `0x00` (M1) et `0x02` (M2) |
| `maqueen.Dir` | `CW = 0x0` (Avant / Forward), `CCW = 0x1` (Arrière / Backward) | `buf = [reg, dir, speed]` |
| `maqueen.motorRun(index, direction, speed)` | `speed` : `0` à `255` (PWM 8-bit) | Moteur gauche = M1, droit = M2 |
| `maqueen.motorStop(motors)` | Arrête M1, M2 ou All (`dir=0, speed=0`) | Frein / roue libre amortie |
| `maqueen.Patrol` | `PatrolLeft = 13`, `PatrolRight = 14` | Broches digitales **P13** (gauche) et **P14** (droite) |
| `maqueen.readPatrol(patrol)` | Retourne **`0` sur ligne noire**, **`1` sur fond blanc** | **Polarité vérifiée sur `maqueen.ts` & Wiki ROB0148-EN** |
| `maqueen.Patrol1` / `maqueen.Voltage` / `maqueen.ltEvent(val, vi, cb)` | `PatrolLeft = 0x10`, `PatrolRight = 0x20`, `Low = 0`, `High = 1` | Callback événementiel sur transition IR |
| `maqueen.Ultrasonic(unit?)` | Retourne la distance en **cm** (`PingUnit.Centimeters`), `500` si hors portée | HC-SR04 : Trig = **P1**, Echo = **P2** (`d / 59`) |
| `maqueen.LED` / `maqueen.LEDswitch` / `maqueen.writeLED(led, state)` | `LEDLeft = 8` (P8), `LEDRight = 12` (P12) ; `turnOn = 1`, `turnOff = 0` | 2 phares LED rouges à l'avant |
| `maqueen.Servos` / `maqueen.servoRun(index, angle)` | `S1 = 0` (reg `0x14`), `S2 = 1` (reg `0x15`), `angle`: `0..180°` | 2 ports servo |
| LEDs RGB NeoPixel | 4 × WS2812B sous le châssis, broche **`DigitalPin.P15`** | `neopixel.create(DigitalPin.P15, 4, NeoPixelMode.RGB)` |
| Buzzer embarqué | Broche **`AnalogPin.P0`** | Piloté via `music.*` |
| Récepteur IR (NEC) | Broche **`DigitalPin.P16`** (`maqueen.IR_read()`, `maqueen.IR_callbackUser(cb)`) | Décodeur NEC |
| `maqueen.IR_read_version()` | Retourne `"ROB0148-EN"` (V4.2) | Registres I2C 50/51 |

### 2.2 Télécommande Gamepad micro:bit (DFRobot DFR0536 V4.0 + compatibilité Joystick:bit V2)
Sources : `wiki.dfrobot.com/dfr0536/`, `github.com/DFRobot/pxt-gamePad`, `wiki.elecfreaks.com/en/microbit/expansion-board/joystick-bit-v2/`.

- **Brochage officiel DFRobot micro:GamePad V4.0 (`DFR0536`)** (dimensions 148 × 57 mm, 2×AAA 3V) :
  - **Joystick analogique 2 axes** :
    - Axe **X** : **`AnalogPin.P1`** (`0` à `1023`, centre ≈ `512`)
    - Axe **Y** : **`AnalogPin.P2`** (`0` à `1023`, centre ≈ `512`)
    - Bouton pression **Z** (clic joystick) : **`DigitalPin.P8`** (actif bas : `0` = appuyé, `1` = relâché)
  - **4 boutons colorés** (actif bas : `0` = appuyé, `1` = relâché) :
    - **C (Rouge / Haut)** : **`DigitalPin.P13`**
    - **D (Vert / Droite)** : **`DigitalPin.P14`**
    - **E (Bleu / Bas)** : **`DigitalPin.P15`**
    - **F (Jaune / Gauche)** : **`DigitalPin.P16`**
  - **2 gâchettes latérales / Boutons A & B déportés** :
    - **Gâchette L (Bouton A)** : **`DigitalPin.P5`** (`input.buttonIsPressed(Button.A)`)
    - **Gâchette R (Bouton B)** : **`DigitalPin.P11`** (`input.buttonIsPressed(Button.B)`)
  - **Actionneurs embarqués** :
    - **Buzzer** : **`AnalogPin.P0`**
    - **Vibreur + LED témoin** : **`DigitalPin.P12`** (`1` = actif, `0` = inactif)
- **Compatibilité multi-extensions dans le Runtime local** :
  - Support natif des lectures directes `pins.analogReadPin(AnalogPin.P1/P2)` et `pins.digitalReadPin(DigitalPin.P8/P13/P14/P15/P16)`
  - Support de l'API `gamePad.*` (`gamePad.keyState(...)`, `gamePad.onEvent(...)`, `gamePad.vibratorMotor(...)`, `gamePad.led(...)`, `gamePad.joystickX()`, `gamePad.joystickY()`)
  - Support de l'API `joystickbit.*` (`joystickbit.initJoystickBit()`, `joystickbit.getRockerValue(RockerType.X/Y)`, `joystickbit.getButton(ButtonType.C/D/E/F)`, `joystickbit.onButtonEvent(...)`, `joystickbit.Vibration_Motor(ms)`).

---

## 3. Calibrage Physique Réel — DFRobot Maqueen Lite (V4.2)

Sources : Fiche technique officielle DFRobot `ROB0148-EN`, données N20 1:150 133 RPM, mesures géométriques châssis & vidéos de suivi de ligne / virages brusques.

### 3.1 Tableau des Paramètres Physiques Calibrés

| Paramètre | Valeur calibrée | Unité | Justification / Source |
| :--- | :---: | :---: | :--- |
| **Dimensions châssis (L × l × H)** | `85 × 81 × 44` | mm | Spec officielle DFRobot Maqueen Lite V4.2 (`81 × 85 × 44 mm`) |
| **Diamètre des roues ($D_w$)** | `42.0` | mm | Roue ABS + pneu caoutchouc silicone N20 (rayon $R_w = 21.0\text{ mm}$) |
| **Largeur des pneus** | `7.0` | mm | Pneu caoutchouc noir N20 standard |
| **Entraxe / Voie ($L_{\text{track}}$)** | `74.0` | mm | Distance centre-à-centre des 2 roues motrices (largeur hors-tout 81 mm − 7 mm) |
| **Position de l'axe moteur** | `-12.0` | mm (arrière du centre châssis) | Moteurs N20 montés à l'arrière sous le compartiment piles |
| **Position de la roue folle POM** | `+31.0` | mm (devant l'axe moteur) | Roue bille POM à l'avant du châssis (empattement ≈ 31–35 mm) |
| **Position capteurs IR (avant)** | `+26.0` | mm devant l'axe des roues | Sous le nez du châssis, juste derrière la roue folle / bord avant |
| **Écartement capteurs IR ($d_{\text{IR}}$)** | `14.5` | mm (centre-à-centre, ±7.25 mm) | Conçu pour encadrer une ligne noire officielle de **15 mm à 20 mm** |
| **Diamètre spot capteur IR** | `3.5` | mm | Zone sensible TCRT5000 / phototransistor à ~3–4 mm du sol |
| **Masse châssis nu** | `75.55` | g | Spec officielle ROB0148-EN (`75.55 g` sans micro:bit ni piles) |
| **Masse BBC micro:bit V2** | `9.0` | g | Carte micro:bit V2 nue |
| **Masse 3 × piles AAA alcalines** | `34.5` | g | 3 × 11.5 g (total avec porte-piles intégré) |
| **Masse capteur HC-SR04** | `8.5` | g | Module ultrason enfiché à l'avant |
| **Masse totale réelle ($m$)** | **`127.5` g (`0.1275 kg`)** | kg | `75.55 + 9.0 + 34.5 + 8.5 ≈ 127.5 g` (ajustable 80–250 g dans l'UI) |
| **Centre de gravité (CoG)** | `+6.0` mm devant l'axe roues | mm | ~65% du poids sur les roues motrices arrière, ~35% sur la bille POM |
| **Moment d'inertie en lacet ($I_z$)** | **`1.45 × 10⁻⁴`** | $\text{kg}\cdot\text{m}^2$ | Approximé par $\frac{1}{12}m(L^2 + W^2)$ + concentration périphérique roues/piles |
| **Rapport de réduction N20** | `1:150` | — | Engrenages tout métal |
| **Vitesse max à vide (4.5 V)** | `133` RPM (`13.93 rad/s`) | RPM | Spec officielle DFRobot ; vitesse linéaire max $\approx 29.2\text{ cm/s}$ |
| **Vitesse réelle en charge (4.5 V, PWM 255)** | **`~26.5` cm/s** (~120 RPM) | cm/s | Compte tenu du rendement mécanique et du poids 127.5 g (dépend de $V_{\text{bat}}$) |
| **Zone morte PWM (frottement sec)** | **`PWM < 24`** (seuil décollage ≈ 26) | 0–255 | En dessous de ~24–28 PWM, le couple ne vainc pas le frottement statique du réducteur N20 |
| **Courbe PWM → couple/vitesse** | Non-linéaire ($\text{eff} = u^{0.82}$) | — | Démarrage brusque après seuil puis légère saturation à haut PWM |
| **Constante de temps moteur ($\tau_m$)** | `0.065` | s | Montée en régime rotor + réducteur N20 (~65 ms pour atteindre 63%) |
| **Distance d'arrêt par inertie** | `~2.2` cm à pleine vitesse | cm | Freinage moteur court-circuité / engrenage 1:150 (irréversibilité partielle) |
| **Adhérence pneus (sol lisse/papier)** | $\mu_{\text{long}} = 0.85$, $\mu_{\text{lat}} = 0.72$ | — | Légère dérive latérale (glissement) perceptible en virage brusque à PWM 255 |
| **Asymétrie moteurs (réalisme)** | ±1.5 % par défaut (réglable 0–10 %) | % | Simule la dispersion réelle des moteurs N20 (légère dérive en ligne droite) |
| **Cône capteur HC-SR04** | Demi-angle `15°` (ouverture `30°`), portée `2..400 cm` | deg / cm | Multi-raycasting (7 rayons horizontaux × 2 hauteurs) + bruit réaliste ±0.4 cm |
| **Pas de temps physique ($\Delta t$)** | **`1/240` s (240 Hz)** fixe | Hz | Intégration semi-implicite / RK2 sans instabilité sur petits corps (127 g) |

### 3.2 Calibration Comportementale (Suivi de ligne & Virages)
- Sur une piste de largeur `18 mm` (scotch d'électricien standard) avec deux capteurs espacés de `14.5 mm` :
  - **Ligne centrée** : les deux capteurs lisent `0` (`0, 0`) → avance droit.
  - **Dérive droite** : capteur gauche quitte la ligne (`1, 0`) → correction à droite.
  - **Dérive gauche** : capteur droit quitte la ligne (`0, 1`) → correction à gauche.
  - **Haute vitesse (PWM 220–255)** dans un virage serré ($R < 10\text{ cm}$) : l'inertie longitudinale ($m \cdot v$) + latérale + la constante de temps moteur ($\tau_m$) font **sortir le robot de la ligne (`1, 1`)** si l'algorithme ne gère pas la mémoire de dernière direction ou ne ralentit pas en courbe — exactement comme sur le vrai Maqueen !
