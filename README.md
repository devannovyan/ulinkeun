# Ulinkeun (ᮅᮜᮤᮔ᮪ᮊᮩᮔ᮪)

Wadah permainan web interaktif modular lintas genre — dilengkapi **tutorial sebelum bermain**, **pratinjau animasi live di dashboard**, **tema terang/gelap**, responsif untuk **HP, tablet, dan PC**, serta dukungan **Mabar Lokal (1 perangkat)** maupun **Mabar Online (hingga 8 pemain per Room)**.

## Modul Permainan Tersedia
1. **Tebak Gambar** — Adu cepat menggambar & menebak (pelukis pertama diacak, menggambar tanpa batas waktu lalu klik OK untuk membuka fase tebak 10 detik, sistem mengevaluasi penjawab benar tercepat; target 3× tebak benar lalu rekap akumulasi pemenang) untuk 2–8 pemain
2. **Ular Tangga** — Permainan papan klasik 2–8 pemain dengan Tangga, Ular, Kartu Kuis Bonus, Perisai Anti-Ular & Senggol Lawan
3. **Balap Ketik** — Balap mobil & motor berbasis kecepatan mengetik dengan grafik WPM
4. **Reversi AI Lab** — Strategi Othello 8×8 dengan mesin Negamax Alpha-Beta PVS, Zobrist TT 64K & Heatmap
5. **Bus Traffic Fever** — Puzzle kemacetan terminal 2.5D anti-deadlock & pencocokan warna penumpang
6. **2048 Fusion** — Puzzle geser dan gabung angka 4×4
7. **Minesweeper Tactical** — Deduksi logika ranjau dengan 3 ukuran papan & mode bendera
8. **Snake Arena** — Arkade ular kanvas 60fps (1 pemain & duel 2 ular lokal)
9. **Memory Matrix** — Latihan memori spasial visual 3×3 hingga 6×6
10. **Sudoku Studio** — Sudoku 9×9 dengan generator valid & deteksi konflik
11. **Brick Breaker Pro** — Arkade pemecah bata 60fps dengan power-up
12. **A* Maze Runner** — Labirin prosedural DFS dengan pembanding jalur terpendek algoritma A*

## Cara Deploy ke GitHub Pages
1. Upload seluruh isi folder `game-studio` ke repository GitHub Anda.
2. Buka **Settings → Pages** pada repository GitHub.
3. Pada **Source**, pilih branch `main` dan folder `/ (root)`, lalu klik **Save**.
4. Tunggu ~1 menit hingga link `https://<username>.github.io/<nama-repo>/` aktif.

*(Mabar Online di GitHub Pages otomatis menggunakan koneksi PeerJS WebRTC dengan Kode Room `UL....` hingga 8 pemain tanpa perlu menjalankan server backend.)*
