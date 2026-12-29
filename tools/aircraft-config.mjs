// Uçak başına model parçaları, kaplamalar, malzeme ayarları ve FlightGear özelliği -> simülatör özelliği eşlemesi.
const GEAR = {
  'gear/gear[0]/position-norm': 'gear0', 'gear/gear/position-norm': 'gear0', 'gear/gear[1]/position-norm': 'gear1', 'gear/gear[2]/position-norm': 'gear2',
  'gear/gear[0]/compression-norm': 'comp0', 'gear/gear/compression-norm': 'comp0', 'gear/gear[1]/compression-norm': 'comp1', 'gear/gear[2]/compression-norm': 'comp2',
  'gear/gear[0]/rollspeed-ms': 'wheel0', 'gear/gear[1]/rollspeed-ms': 'wheel1', 'gear/gear[2]/rollspeed-ms': 'wheel2',
};
const g = (n) => `sim/multiplay/generic/float[${n}]`;

export const AIRCRAFT = {
  f16: {
    parts: [
      { ac: 'f16.ac', xml: 'F-16.xml' },
      { ac: 'nozzle.ac', offset: [4.617, 0, 0] },
      { ac: 'InnerBrakeLower.ac', xml: 'InnerBrakeLower.xml' }, { ac: 'InnerBrakeUpper.ac', xml: 'InnerBrakeUpper.xml' },
      ...Array.from({ length: 16 }, (_, i) => ({ ac: 'nozzle-section.ac', xml: 'nozzle-section.xml', offset: [4.617, 0, 0], roll: i * 22.5 })),
    ],
    exclude: [/^Fan$/, /FanSpinning/, /HighSpeed/, /^FanR\.001$/, /Chute/, /Flame/, /PosLight/, /AntiCollision/, /Formation/, /^Rect$/, /LogoPilot/, /RNLAF/, /^Turbine$/, /WStation/, /Link16/],
    textures: { 'f16.png': 'THK-1004.png', 'f16trans.png': 'turkish.logos.png', 'nozzle-section.png': 'nozzle-section.png', 'nozzle-ring.png': 'nozzle-ring.png' },
    rough: 0.52, metal: 0.05,
    materials: [
      { name: 'canopy', match: /^Canopy(Back|Forward)(In|Out)side/, noTexture: true, color: [0.16, 0.13, 0.07], alpha: 0.28, rough: 0.04, metal: 0.4 },
      { name: 'nozzle', match: /^(us|ls)\d|NozzleRing/, rough: 0.38, metal: 0.85 },
      { name: 'tyre', match: /Tire/, rough: 0.85 },
    ],
    props: {
      ...GEAR, 'surface-positions/rudder-pos-norm': 'rudder', [g(4)]: 'elevR', 'surface-positions/elevator-pos-norm': 'elevL', [g(5)]: 'flaperonL', [g(6)]: 'flaperonR',
      'surface-positions/flap-pos-norm': 'slat', 'surface-positions/speedbrake-pos-norm': 'speedbrake', [g(7)]: 'steer', [g(0)]: 'nozzle', 'engines/engine[0]/n1': 'fan',
      'rotors/main/blade[0]/position-deg': 'wheel0', 'rotors/main/blade[1]/position-deg': 'wheel1', 'rotors/main/blade[2]/position-deg': 'wheel2',
    },
  },
  f15: {
    parts: [{ ac: 'f15c.ac', xml: 'f15c.xml' }, { ac: 'nozzleL.ac', xml: 'nozzle-L.xml' }, { ac: 'nozzleR.ac', xml: 'nozzle-R.xml' }],
    excludeGroups: ['f15d-canopy', 'aim-9', 'aim-120', 'mk-84', 'rails', 'aim-7', 'tanks'],
    exclude: [/Fasteners/, /Mirror/, /CanopyLock/, /CanopyRefuel/, /StandbyCompass/, /radio-call/, /^aim/, /^mk84/, /^su59/, /^adu552/, /^lau128/, /^tank-/, /^CFT/, /convexhull/, /EngineCovers/, /ladder/, /CanopyWire/, /lightBulb/i, /HighSpeed/, /^Fan[LR]\.001/, /WingSlimmer/, /handle/, /CollisionLights/],
    textures: { 'livery.AF80-0007.jpg': 'livery.AF80-0007.jpg', 'common.png': 'common.png' },
    rough: 0.55, metal: 0.05,
    materials: [
      { name: 'canopy', match: /^(Canopy|Windscreen)Glass/, noTexture: true, color: [0.12, 0.14, 0.15], alpha: 0.25, rough: 0.04, metal: 0.3 },
      { name: 'nozzle', match: /Petal|^Nozzle/, rough: 0.4, metal: 0.8 },
      { name: 'tyre', match: /wheel/i, rough: 0.8 },
    ],
    props: {
      ...GEAR, 'controls/flight/NWS': 'steer', [g(4)]: 'elevL', [g(5)]: 'elevR', [g(2)]: 'ailL', [g(3)]: 'ailR', [g(1)]: 'rudder', 'surface-positions/flap-pos-norm': 'flap',
      'surface-positions/speedbrake-pos-norm': 'speedbrake', 'engines/engine[0]/n1': 'fan', 'engines/engine[1]/n1': 'fan', [g(10)]: 'nozzle', [g(11)]: 'nozzle', [g(12)]: 'ramp', [g(13)]: 'ramp',
    },
  },
  f22: {
    parts: [{ ac: 'f22.ac', xml: 'f22.xml' }],
    exclude: [/^hud/, /^screen/, /pilot-view/, /F119/, /air-intake-control/],
    textures: { 'x5.png': 'x5.png', 'gear.png': 'gear.png' },
    rough: 0.55, metal: 0.15, texGain: 0.72,
    materials: [
      { name: 'canopy', match: /^canopy$/, noTexture: true, color: [0.35, 0.24, 0.08], alpha: 0.42, rough: 0.05, metal: 0.55 },
      { name: 'nozzle', match: /vector/, rough: 0.42, metal: 0.8 },
      { name: 'tyre', match: /wheel/, rough: 0.8 },
    ],
    props: {
      ...GEAR, 'surface-positions/rudder-pos-norm': 'rudder', 'surface-positions/right-taileron-pos-norm': 'elevR', 'surface-positions/left-taileron-pos-norm': 'elevL', 'engines/engine[0]/vector-norm': 'vector',
      'surface-positions/right-aileron-pos-norm': 'ailR', 'surface-positions/left-aileron-pos-norm': 'ailL', 'surface-positions/right-flap-pos-norm': 'flap', 'surface-positions/left-flap-pos-norm': 'flap',
      'surface-positions/slat-pos-norm': 'slat', 'surface-positions/speedbrake-pos-norm': 'speedbrake',
    },
  },
  a320: {
    parts: [{ ac: 'A320-216.ac', xml: 'fuselage.xml', exclude: [/WingtipFence/, /^navglass$/] }, { ac: 'CFMLEAP1A.ac', xml: 'leap.xml' }],
    exclude: [/Placards/, /^Rat/, /ULD45/, /FanSpinning/, /NurbsPath/, /^Cargo\d\.Inner/, /^Door[LR]\d\.Inner/, /CargoDoorActuators/],
    textures: { 'Fuse-Main.png': 'DLH-fuselage.png', 'Static-Elements.png': 'Static-Elements.png', 'LandingGears.png': 'LandingGears.png', 'engine-leap1a.png': 'CFM-LEAP-white.png', 'placards.png': 'placards.png' },
    rough: 0.32, metal: 0,
    materials: [
      { name: 'glass', match: /Windsheild/, color: [0.05, 0.06, 0.07], rough: 0.05, metal: 0.5 },
      { name: 'intake', match: /^Intake/, rough: 0.22, metal: 0.95 },
      { name: 'exhaust', match: /^Exhaust/, rough: 0.35, metal: 0.8 },
      { name: 'gear', match: /^(MLG|NLG)(Wheels|Fitting|Sliding|Torque)/, rough: 0.6 },
    ],
    props: {
      ...GEAR, 'systems/hydraulic/gear/door-left': 'door1', 'systems/hydraulic/gear/door-right': 'door2', 'systems/hydraulic/gear/door-nose': 'door0', [g(1)]: 'steer',
      [g(8)]: 'rudder', [g(9)]: 'stab', [g(4)]: 'elevL', [g(5)]: 'elevR', [g(6)]: 'ailL', [g(7)]: 'ailR', [g(12)]: 'flap', [g(11)]: 'slat',
      ...Object.fromEntries([1, 2, 3, 4, 5].flatMap((i) => [[`systems/fcs/spoiler-l${i}/final-deg`, `spL${i}`], [`systems/fcs/spoiler-r${i}/final-deg`, `spR${i}`]])),
      'engines/engine[3]/n1': 'fan', 'engines/engine[4]/n1': 'fan', 'engines/engine[0]/reverser-pos-norm': 'reverser', 'engines/engine[1]/reverser-pos-norm': 'reverser',
      'controls/lighting/landing-light-pos-l': 'landingLight', 'controls/lighting/landing-light-pos-r': 'landingLight',
    },
  },
  b738: {
    parts: [
      { ac: '737-800.ac', xml: '738.xml' }, { ac: 'LWing.ac', xml: 'LWing.xml' }, { ac: 'RWing.ac', xml: 'RWing.xml' }, { ac: 'HorzStab.ac', xml: 'HorzStab.xml' },
      { ac: 'VertStab.ac', xml: 'VertStab.xml' }, { ac: 'nosegear.ac', xml: 'NoseGear.xml' }, { ac: 'winglet.ac', xml: 'winglet.xml' },
    ],
    exclude: [/^a-light/],
    textures: { '737-800.png': 'THY-800.png' },
    rough: 0.3, metal: 0,
    materials: [
      { name: 'glass', match: /^windows$/, noTexture: true, color: [0.04, 0.05, 0.06], rough: 0.05, metal: 0.5 },
      { name: 'exhaust', match: /engcore|apuexht/, rough: 0.35, metal: 0.8 },
      { name: 'tyre', match: /tyre/, rough: 0.85 },
    ],
    props: {
      ...GEAR, 'surface-positions/flap-pos-norm': 'flap', [g(7)]: 'ailL', [g(8)]: 'ailR', [g(9)]: 'elevL', [g(10)]: 'elevR', [g(11)]: 'rudder', 'sim/multiplay/generic/short[0]': 'steer',
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`controls/flight/spoiler-${i + 1}`, `sp${i + 1}`])),
      'engines/engine[0]/n1': 'fan', 'engines/engine[1]/n1': 'fan', 'engines/engine/reverser-pos-norm': 'reverser', 'engines/engine[1]/reverser-pos-norm': 'reverser',
    },
  },
};
