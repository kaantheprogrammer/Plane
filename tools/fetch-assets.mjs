// Açık kaynak ham verileri .cache/ altına indirir (paralel; var olan dosyayı tekrar indirmez).
import fs from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';

const F16 = 'https://raw.githubusercontent.com/NikolaiVChr/f16/master/Models';
const A320 = 'https://raw.githubusercontent.com/legoboyvdlp/A320-family/dev/Models';
const FGA = 'https://svn.code.sf.net/p/flightgear/fgaddon/trunk/Aircraft';
const JSB = 'https://raw.githubusercontent.com/JSBSim-Team/jsbsim/master';
const OUR = 'https://davidmegginson.github.io/ourairports-data';
const B738 = `${FGA}/737-800/Models`, F15 = `${FGA}/F-15/Models`, F22 = `${FGA}/Lockheed-Martin-FA-22A-Raptor/Models`;

const list = {
  'f16/f16.ac': `${F16}/f16.ac`, 'f16/F-16.xml': `${F16}/F-16.xml`,
  'f16/nozzle.ac': `${F16}/nozzle.ac`, 'f16/nozzle-section.ac': `${F16}/nozzle-section.ac`, 'f16/nozzle-section.xml': `${F16}/nozzle-section.xml`,
  'f16/nozzle-section.png': `${F16}/nozzle-section.png`, 'f16/nozzle-ring.png': `${F16}/nozzle-ring.png`,
  'f16/InnerBrakeLower.ac': `${F16}/InnerBrakeLower.ac`, 'f16/InnerBrakeUpper.ac': `${F16}/InnerBrakeUpper.ac`,
  'f16/InnerBrakeLower.xml': `${F16}/InnerBrakeLower.xml`, 'f16/InnerBrakeUpper.xml': `${F16}/InnerBrakeUpper.xml`,
  'f16/THK-1004.png': `${F16}/Liveries/Block50/07-1004.png`, 'f16/turkish.logos.png': `${F16}/Liveries/Block50/turkish.logos.png`,
  'f16/f16.png': `${F16}/f16.png`, 'f16/canopy2.png': `${F16}/Effects/glass/canopy2.png`,
  'f15/f15c.ac': `${F15}/f15c.ac`, 'f15/f15c.xml': `${F15}/f15c.xml`, 'f15/common.png': `${F15}/common.png`,
  'f15/livery.AF80-0007.jpg': `${F15}/Liveries/livery.AF80-0007.jpg`,
  'f15/nozzleL.ac': `${F15}/nozzleL.ac`, 'f15/nozzleR.ac': `${F15}/nozzleR.ac`, 'f15/nozzle-L.xml': `${F15}/nozzle-L.xml`, 'f15/nozzle-R.xml': `${F15}/nozzle-R.xml`,
  'f22/f22.ac': `${F22}/Lockheed-Martin-FA-22A-Raptor.ac`, 'f22/f22.xml': `${F22}/F-22-JSBSIM-Model-File.xml`,
  'f22/x5.png': `${F22}/Liveries/x5.png`, 'f22/gear.png': `${F22}/gear.png`,
  'a320/A320-216.ac': `${A320}/Fuselage/res/A320-216.ac`, 'a320/CFMLEAP1A.ac': `${A320}/Fuselage/res/CFMLEAP1A.ac`,
  'a320/fuselage.xml': `${A320}/Fuselage/fuselage.xml`, 'a320/leap.xml': `${A320}/Fuselage/a320.cfm.leap.xml`,
  'a320/Fuse-Main.png': `${A320}/Fuselage/res/Fuse-Main.png`, 'a320/Static-Elements.png': `${A320}/Fuselage/res/Static-Elements.png`,
  'a320/LandingGears.png': `${A320}/Fuselage/res/LandingGears.png`, 'a320/placards.png': `${A320}/Fuselage/res/placards.png`,
  'a320/engine-leap1a.png': `${A320}/Fuselage/res/engine-leap1a.png`, 'a320/DLH-fuselage.png': `${A320}/Liveries/PW-NEO/4k/DLH-fuselage.png`, 'a320/CFM-LEAP-white.png': `${A320}/Liveries/CFM-NEO/2k/CFM-LEAP-white.png`,
  ...Object.fromEntries(['737-800.ac', 'LWing.ac', 'RWing.ac', 'HorzStab.ac', 'VertStab.ac', 'nosegear.ac', 'winglet.ac', '738.xml', 'LWing.xml', 'RWing.xml', 'HorzStab.xml', 'VertStab.xml', 'NoseGear.xml', 'winglet.xml', '737-800.png'].map((f) => [`b738/${f}`, `${B738}/${f}`])),
  'b738/THY-800.png': `${B738}/Liveries-800/THY-800.png`,
  'jsbsim/f16.xml': `${JSB}/aircraft/f16/f16.xml`, 'jsbsim/f15.xml': `${JSB}/aircraft/f15/f15.xml`, 'jsbsim/f22.xml': `${JSB}/aircraft/f22/f22.xml`,
  'jsbsim/F100-PW-229.xml': `${JSB}/engine/F100-PW-229.xml`, 'jsbsim/F119-PW-1.xml': `${JSB}/engine/F119-PW-1.xml`, 'jsbsim/CFM56.xml': `${JSB}/engine/CFM56.xml`,
  'geo/airports.csv': `${OUR}/airports.csv`, 'geo/runways.csv': `${OUR}/runways.csv`,
};

const root = path.resolve(import.meta.dirname, '../.cache');
const queue = Object.entries(list).filter(([f]) => !existsSync(path.join(root, f)));
console.log(`${Object.keys(list).length} dosya, indirilecek: ${queue.length}`);
let failed = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let job; (job = queue.shift()); ) {
    const [file, url] = job;
    const r = await fetch(url).catch((e) => ({ ok: false, status: e.message }));
    if (!r.ok) { console.error('HATA', r.status, url); failed++; continue; }
    const out = path.join(root, file);
    await fs.mkdir(path.dirname(out), { recursive: true });
    await fs.writeFile(out, Buffer.from(await r.arrayBuffer()));
  }
}));
process.exit(failed ? 1 : 0);
