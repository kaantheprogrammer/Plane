# Plane: tarayıcıda uçuş simülatörü

Gerçek uydu görüntüsü ve gerçek arazi üzerinde, gerçek uçakların aerodinamik verileriyle uçulan 3B simülatör. Three.js / WebGL2, TypeScript, Vite.

## Çalıştırma

```bash
npm install
npm run dev        # http://localhost:5173
```

Yayın sürümü: `npm run build`, ardından `npm run preview`. `dist/` klasörü herhangi bir statik sunucuya konabilir.

Harita canlı indirildiği için **internet bağlantısı gerekir**. Güncel Chrome, Edge ya da Firefox ve donanım hızlandırma önerilir.

## Uçaklar

| Uçak | Kumanda sistemi |
|---|---|
| F-16C Fighting Falcon | g komutlu fly-by-wire, hücum açısı ve g sınırlayıcı |
| F-15C Eagle | CAS destekli kumanda, diferansiyel kuyruk |
| F-22A Raptor | Fly-by-wire, itki yönlendirme |
| Airbus A320neo | Airbus "normal law", zarf korumaları, otomatik trim |
| Boeing 737-800 | Klasik kumanda, yunuslama trimi, yalpa sönümleyici |

7.000'den fazla havalimanı ve 8.600 pist seçilebilir (OurAirports; 4.000 ft üstü kaplamalı pistler).

## İlk uçuş

**Kalkış:** `N` park frenini bırak → `R` tam gaz → hız bandındaki VR'de `↓` ile burnu kaldır → tekerler kesilince `G` takım yukarı → `X` flap topla.

**İniş:** Menüden "Son yaklaşma" ile başla. Elle uçabilir ya da `I` (ILS) ve `U` (otomatik gaz) ile uçağa indirtebilirsin. Tekerler değince `T` ters itki, `B` fren.

## Tuşlar

| | |
|---|---|
| Çubuk | ok tuşları ya da `W A S D` (`↓` / `S` burnu kaldırır), hassas kumanda için `Shift` |
| Dümen, burun tekeri | `Q` `E` |
| Gaz | `R` artır, `F` azalt, `0`–`9` yüzde |
| Takım, flap | `G`, `V` aç / `X` topla |
| Fren, park freni, otomatik fren | `B` ya da Boşluk, `N`, `Y` |
| Hız freni / spoyler, ters itki | `H`, `T` |
| Otopilot, otomatik gaz, ILS, pist seçimi | `O`, `U`, `I`, `Tab` |
| Kamera, fareyle uçuş | `C`, `M` |
| Işıklar, gösterge gizle, ses | `L`, `J`, `Z` |
| Duraklat, yeniden başlat, yardım, menü | `P`, `Backspace`, `K`, `Esc` |

Oyun kumandası ve joystick takılınca kendiliğinden tanınır.

## Nasıl çalışıyor

- `src/physics/`: 6 serbestlik dereceli katı gövde, tablo tabanlı aerodinamik, motor modeli, ISA atmosfer, rüzgâr/türbülans, yaylı iniş takımı ve lastik sürtünmesi, uçuş kontrol bilgisayarları, otopilot.
- `src/world/`: küresel dünya üzerinde dörtlü ağaç arazi, uydu görüntüsü, OSM binaları, pistler ve ışıkları, fiziksel gökyüzü.
- `src/render/`: hacimsel bulutlar, bloom, AgX ton eşleme.
- `src/aircraft/`: model animasyonları (kumanda yüzeyleri, takım, lüle), ışıklar, alev, iz.
- `tools/`: ham verileri indirip dönüştüren betikler. `public/` içindeki hazır çıktılar için çalıştırmak gerekmez; baştan üretmek için `npm run assets`.

## Testler

`npm test` her uçağa bir uçuş kartı uçurur: kalkış mesafesi, tırmanış, azami hız, g ve yatış hızı, ILS inişi (yan rüzgâr, türbülans, eğimli pist) ve kumanda yüzeylerinin modeldeki yönleri.

## Bilinen sınırlar

- Yolcu uçaklarının kokpitinde ayrıntılı 3B gösterge paneli yok; göstergeler ekran üzerinde çizilir. Savaş uçaklarında modelin kendi kokpiti ve HUD kullanılır.
- Binalar OSM taban alanı ve yüksekliğinden üretilir, cepheleri temsilidir. Ağaçlar 3B değildir.
- Hasar, silah ve çok oyunculu yoktur. Eğitim ya da gerçek uçuş hazırlığı için kullanılamaz.

## Lisans

GPL-2.0-or-later ([LICENSE](LICENSE)). Uçak modelleri ve uçuş verileri GPL kaynaklardan geldiği için proje de GPL'dir. Kaynaklar ve harita kullanım koşulları: [CREDITS.md](CREDITS.md).
