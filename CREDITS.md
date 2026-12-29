# Kaynaklar

## Uçak modelleri ve kaplamalar (GPL-2.0)
`tools/build-aircraft.mjs` ile glTF'ye dönüştürülmüş, sadeleştirilmiş ve animasyonları yeniden eşlenmiştir.

- F-16: https://github.com/NikolaiVChr/f16
- A320neo: https://github.com/legoboyvdlp/A320-family
- 737-800, F-15, F-22: FlightGear FGAddon, https://sourceforge.net/p/flightgear/fgaddon/

Kaplamalardaki havayolu ve hava kuvveti adları ile amblemleri sahiplerine aittir; bu proje onlarla bağlantılı değildir.

## Aerodinamik ve motor verileri
- JSBSim örnek uçakları (f16, f15, f22) ve motor dosyaları: https://github.com/JSBSim-Team/jsbsim. Yayımlanmış performans değerlerine göre düzeltilmiştir (`src/physics/aircraft.ts`).

## Harita (çalışma anında indirilir)
- Uydu görüntüsü: Esri World Imagery. © Esri, Maxar, Earthstar Geographics ve GIS kullanıcı topluluğu. **Esri'nin kullanım koşullarına tabidir**; kamuya açık ya da ticari yayından önce koşulları inceleyin ve gerekiyorsa kendi anahtarınızı kullanın.
- Yükseklik: Mapzen Terrain Tiles (AWS Open Data), https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- Binalar ve yollar: © OpenStreetMap katkıcıları (ODbL), OpenFreeMap / OpenMapTiles üzerinden
- Gece ışıkları: NASA GIBS, VIIRS Black Marble 2016
- Havalimanları ve pistler: OurAirports (kamu malı)

## Yazılım
three.js (MIT), pbf ve @mapbox/vector-tile (BSD-3-Clause), earcut (ISC), Overpass yazı tipi (OFL-1.1)
