# MARS // Modüler Koloni Simülasyonu

Minimalist estetiğe sahip, tamamen mühendislik mantığına ve kaynak akışına dayalı, harici görsel dosyası gerektirmeyen HTML5 Canvas Mars koloni kurma ve hayatta kalma oyunu.

## Özellikler
- **Saf Vektör & Partikül Görseller:** Mars yüzeyi, kraterler, cam tünellerde akan kaynak partikülleri, tekerlek izi bırakan otonom robotlar, gece/gündüz döngüsü ve toz fırtınaları.
- **Ayrık Mimari & Sabit Zaman Adımı (`FIXED_DT = 1/30s`):** Simülasyon mantığı (`src/sim/`), çizim katmanı (`src/render/`) ve arayüz (`src/ui/`) tamamen ayrılmıştır.
- **Sadeleştirilmiş Üretim Zinciri:**
  - `Buz` → **Su Kubbesi** → `Su` → **Tarım Kubbesi** → `Gıda`
  - `Ham Metal` → **Metal İşleme** → `Metal` (inşa, tünel, robot ve yükseltme)
  - `Su + Gıda` → **Kuluçka Kubbesi** → Yeni Koloni Bireyi (`4 dk`, her çalışan verimi `2x` artırır)
- **Merkez Üs Veri Merkezi & Kitapçık:** Merkez Üsse tıklandığında canlı üretim/tüketim özeti ve oyun rehberi açılır.
- **Otomatik Kayıt:** İlerleme `localStorage` üzerinde otomatik kaydedilir.

## Çalıştırma
`index.html` dosyasını doğrudan herhangi bir modern tarayıcıda açmanız yeterlidir.
