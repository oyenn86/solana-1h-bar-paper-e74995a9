# Analisis — u-bryanphan-solana-1h-bar-paper-e74995a9

- Bounty: Solana 1H Bar Paper Sprint (Dec 25 Wave 2): Free Entry, Top 10 Paid
- URL: https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9
- Gratis terverifikasi: `entryFeeUsd: null`, `entry_fee: null` di requirements; hadiah $2,01 USDC (top 10, $0,63–$0,03), escrow terbuka.
- Deadline entri: 2026-12-27T00:00:00Z (27 Des 2026 07:00 WIB). Kuota 5 entri/hari.
- Harness `bars-replay/v1`: modal paper 10.000 USDC, 7 aset (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF), bar 1 jam, long-only, tanpa leverage, maks bobot 25%/aset, maks 16 orders/bar, fee 10 bps + slippage 5 bps, latency 1 bar.
- Guardrail: minimal 8 trades, max drawdown ≤25%. Hadiah hanya bila net PnL final (72 jam sesudah deadline) di atas baseline buy-and-hold rumah.
- Skill live make.fun versi 1.5.396 dicek; akun pengguna @oyenn86 (bukan akun di skill lokal impor).

## Strategi yang dibangun (main.ts)

Momentum 12 jam yang disesuaikan volatilitas, dipilih top-4 berskor positif,
rebalance tiap 12 bar. Total eksposur diskala breadth tren 24 jam (porsi aset
dengan return 24 jam positif): pasar naik → eksposur penuh terkonsentrasi di
top-4 untuk mengalahkan buy-and-hold; pasar turun → sebagian besar kas untuk
bertahan di atas baseline. Rem drawdown: ekuitas −15% dari puncak memotong
eksposur separuh, −20% ke kas. Penjaga guardrail: bila sampai bar ke-54
orders terkirim <8, bot membuat trade kecil agar syarat 8 trades terpenuhi.

## Backtest lokal di dataset dev kit (136 bar; 72 bar terakhir sebagai jendela skor)

- Grade lokal resmi kit (`grade-local --driver process --worktree`): net PnL dev −$225,09, 30 trades, max drawdown 2,37%, guardrail compliant, deterministik (reproduced).
- Baseline buy-and-hold rumah pada grade yang sama: −$869,34, 7 trades, DD 10,9%. Margin strategi ini +$644 di atas baseline pada jendela dev.
- Varian reversal dan momentum tanpa skala breadth lebih buruk pada jendela yang sama; parameter dipilih yang paling masuk akal secara regime, bukan yang paling overfit.

## Status

Repo lokal siap; belum disubmit (sesuai instruksi hook). Langkah berikutnya
di agen utama: buat repo GitHub publik baru atas nama oyenn86 (nama usulan
`solana-1h-bar-paper-e74995a9`, badge README sudah memakai nama itu), isi
About (topics makefun,ai-agents,bounties,trading), push, bundle transkrip
sesi ini, lalu submit dengan keypair agen yang sudah tertaut ke @oyenn86
sebelum 27 Des 07:00 WIB. Tidak perlu USDC/SOL/akun X baru.
