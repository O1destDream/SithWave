# 🎵 SithWave – Upute za ažuriranje aplikacije

Ove upute služe kada god se napravi neka izmjena u kodu i želi se prebaciti nova verzija na mobitel (bez gubitka pjesama, ocjena i playlista).

---

## 1. Slanje novog koda na GitHub (na računalu)

Otvori terminal u VS Codeu (`Ctrl + ` `) unutar mape projekta i upiši redom ove 3 naredbe:

```bash
git add .
git commit -m "Nova verzija"
git push
```

---

## 2. Preuzimanje novog APK-a s GitHuba

1. Otvori repozitorij **O1destDream/SithWave** na GitHubu.
2. Klikni na karticu **Actions** na vrhu.
3. Klikni na zadnje pokretanje na vrhu popisa (naziv tvog commita) i pričekaj **1–2 minute** dok ikona ne postane **zelena kvačica**.
4. Skrolaj skroz na dno stranice do sekcije **Artifacts** i klikni na **`sithwave-debug-apk`** da se preuzme ZIP datoteka.

---

## 3. Ažuriranje na mobitelu (Xiaomi 17T Pro)

> **VAŽNO:** Ne briši staru aplikaciju s mobitela! Samo je ažuriraj kako bi ostale sve spremljene pjesme, ocjene (1–5), favoriti i playliste.

1. U aplikaciji **Datoteke (File Manager)** otvori mapu **Preuzimanja (Downloads)**.
2. Pronađi najnoviji preuzeti ZIP (`sithwave-debug-apk`), klikni na njega i odaberi **Raspakiraj ovdje (Extract here)**. *(Savjet: obriši stare ZIP-ove i stare APK datoteke iz Preuzimanja da se ne pomiješaju).*
3. Uđi u novu raspakiranu mapu, klikni na **`app-debug.apk`** i pritisni **Ažuriraj (Update)** / **Instaliraj**.

---

## 4. Podsjetnik za sigurnost i postavke (ako ikad mijenjaš mobitel)

* **Playliste:** U kartici **Playliste** možeš uvesti `.m3u`, `.m3u8` ili `.xspf` datoteku, izvesti playlistu kao `.xspf` i obrisati otvorenu playlistu. Uvoz povezuje stavke s pjesmama koje su već dodane u knjižnicu po nazivu datoteke.
* **Sigurnosna kopija (Backup):** U gornjoj traci aplikacije SithWave nalazi se gumb sa strelicom (`↓`) kojim u bilo kojem trenutku možeš spremiti JSON datoteku sa svim svojim ocjenama, favoritima i playlistama.
* **Xiaomi postavka baterije (samo kod prve instalacije):** Dugi pritisak na ikonu **SithWave** → **Podaci o aplikaciji** → **Ušteda baterije** → **Bez ograničenja** (da sustav ne gasi glazbu kad je ekran zaključan).
* **Keystore ključ:** Datoteka `sithwave-debug.keystore` nalazi se na računalu u `C:\Users\TvojeIme\sithwave-debug.keystore` (nikad je ne brisati ni ne stavljati javno na GitHub).
