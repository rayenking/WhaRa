# Prompt untuk sesi Rynamic: integrasi langsung dengan WhaRa

> Salin semua yang ada di bawah garis ini ke sesi Claude Code Rynamic (`~/Tools/rynamic`).

---

Cuy, aku mau Rynamic bisa nerima notifikasi **langsung dari WhaRa** (app WhatsApp Web aku, Tauri/Rust, repo `~/Tools/WhaRaRust`, bundle id `com.whara.desktop`), bukan lewat database Notification Center atau baca banner pakai Accessibility. Di WhaRa ini nanti jadi pilihan: default tetap notifikasi macOS, tapi kalau user pilih "Rynamic", semua notif WhaRa dikirim ke Rynamic. Sisi WhaRa dikerjain di sesi lain; kamu kerjain **sisi Rynamic** sesuai protokol di bawah. Protokolnya kontrak bersama, jadi jangan ubah nama field/tipe tanpa bilang aku.

## Kenapa

- Sekarang notif WhatsApp ke Rynamic itu tidak langsung: telat ~5 detik (DB), butuh Full Disk Access / Accessibility, Open/Reply ngeklik banner macOS (rapuh), dan call cuma kebaca dari judul jendela WhatsApp resmi.
- WhaRa tahu semuanya langsung dari WhatsApp Web: pengirim, isi, foto profil, id chat, status call, jumlah unread. WhaRa juga bisa **ngejalanin aksinya sendiri** (buka chat, kirim balasan, accept/decline/end call, mute), jadi Rynamic nggak perlu Accessibility buat WhaRa.

## Transport

- **Rynamic = server**, WhaRa = client. Unix domain socket (bukan TCP, bukan DistributedNotificationCenter, karena isi pesan WhatsApp itu privat dan distributed notifications bisa didengar proses lain).
- Path: `~/Library/Application Support/Rynamic/bridge.sock`. Folder `0700`, socket `0600`. Hapus socket basi waktu start.
- Cek peer pakai `getsockopt(LOCAL_PEERCRED)`: tolak kalau uid beda dari uid Rynamic. (Opsional: `LOCAL_PEERPID` + `SecCodeCopyGuestWithAttributes` untuk log bundle id.)
- Framing: **NDJSON**, satu objek JSON UTF-8 per baris, maksimal 512 KiB per baris (baris lebih panjang: tutup koneksi).
- Satu koneksi bisa dua arah: WhaRa kirim event, Rynamic kirim aksi di koneksi yang sama.
- WhaRa reconnect sendiri kalau Rynamic mati/restart (backoff), dan balik ke notif macOS selama Rynamic nggak bisa dihubungi. Jadi Rynamic nggak perlu buffer apa pun buat WhaRa.

## Protokol v1

Semua pesan punya `"type"`. Field yang tidak dikenal **diabaikan** (biar bisa nambah field tanpa bikin versi baru). `id` notifikasi itu string opaque dari WhaRa; notifikasi baru dengan `id` yang sama **menggantikan** yang lama (stack per chat).

### WhaRa → Rynamic

```jsonc
// Pesan pertama setelah connect.
{"type":"hello","protocol":1,"app":"WhaRa","bundleID":"com.whara.desktop","version":"0.x.y",
 "capabilities":["notify","open","reply","dismiss","unread","call"]}

// Notifikasi baru (atau pengganti untuk id yang sama).
{"type":"notification","id":"tag:ABC123","title":"Danii","subtitle":"ROSEILHAM",   // subtitle: nama grup, boleh kosong
 "body":"ayo main","date":"2026-12-14T10:31:00Z",
 "icon":"<base64 JPEG 128x128, boleh null>","canReply":true}

// WhatsApp menutup notifikasi (mis. chat-nya sudah dibaca di HP/WhaRa): hilangkan dari island & history aktif.
{"type":"retract","id":"tag:ABC123"}

// Total unread WhatsApp (badge). Kirim saat berubah.
{"type":"unread","count":34}

// Status call. state: "incoming" | "ongoing" | "ended". kind: "voice" | "video".
{"type":"call","id":"call-1","state":"incoming","caller":"Danii","kind":"voice",
 "icon":"<base64 atau null>","since":"2026-12-14T10:32:00Z","muted":false,
 "canAnswer":true,"canDecline":true,"canHangUp":false,"canMute":false}

// Balasan untuk aksi dari Rynamic.
{"type":"result","requestId":"r-42","ok":true}
{"type":"result","requestId":"r-43","ok":false,"error":"chat not found"}
```

### Rynamic → WhaRa

```jsonc
// Semua aksi pakai requestId unik; WhaRa balas dengan {"type":"result",...}.
{"type":"action","requestId":"r-42","action":"open","id":"tag:ABC123"}      // fokus WhaRa + buka chat itu
{"type":"action","requestId":"r-43","action":"reply","id":"tag:ABC123","text":"otw"} // kirim balasan dari island
{"type":"action","requestId":"r-44","action":"dismiss","id":"tag:ABC123"}   // user tutup di island (WhaRa nggak ngapa-ngapain ke chat)
{"type":"action","requestId":"r-45","action":"answer","id":"call-1"}
{"type":"action","requestId":"r-46","action":"decline","id":"call-1"}
{"type":"action","requestId":"r-47","action":"hangup","id":"call-1"}
{"type":"action","requestId":"r-48","action":"mute","id":"call-1"}       // "unmute" juga
```

`can*` di event call menentukan tombol mana yang boleh ditampilkan; jangan tampilkan tombol yang `false`.

## Yang perlu kamu bikin di Rynamic

1. **`AppBridge` server** (file baru, mis. `AppBridge.swift`): listen socket di atas, terima banyak client (siap buat app lain nanti, bukan khusus WhaRa), parse NDJSON, log ke `Rynamic.log` tanpa isi pesan (cukup type, id, panjang body).
2. **Notifikasi dari bridge masuk ke pipeline yang sama** dengan `NotifItem`: muncul di island, history, dan stack per sender seperti biasa. Tambah sumber, mis. `enum Source { case database, banner, bridge(clientID) }`, plus `bridgeID` (id dari WhaRa). Icon: foto profil dari `icon` kalau ada, kalau nggak ada pakai icon app WhaRa (`NSWorkspace` dari bundle id).
3. **Aksi untuk item `.bridge`** jangan lewat `BannerActions`/Accessibility:
   - Open → kirim `action: open`; Reply → `action: reply` (tunggu `result`, pakai `replyStatus`/`sending` yang sudah ada buat sukses/gagal, timeout 10 detik); Close/swipe/clear → `action: dismiss`.
   - `canReply` diambil dari event, bukan dari `replyApps`.
   - `retract` → hapus item itu dari island/history aktif.
4. **Dedup:** kalau ada client bridge dengan bundle id `com.whara.desktop` yang connect, **abaikan notifikasi dari DB/banner untuk bundle id itu** (kalau user setting WhaRa-nya masih macOS, WhaRa nggak connect, jadi jalur lama tetap jalan).
5. **Call dari bridge** masuk ke `CallMonitor`/`ActivityCenter` sebagai sumber tambahan: `incoming` → `IncomingCallPill` dengan Accept/Decline yang kirim aksi (bukan AX press); `ongoing` → `CallPill` dengan timer dari `since`, plus End/Mute **cuma kalau** `canHangUp`/`canMute` true (ini nyelesaiin masalah end call yang nggak bisa di Chrome, khusus untuk call WhaRa); `ended` → hapus. Kalau CoreAudio juga deteksi mic dipakai oleh proses WhaRa/WebKit, jangan bikin pill dobel.
6. **Unread:** opsional, tampilkan di widget idle "notification count" atau badge kecil pakai `count` terakhir dari WhaRa.
7. **Settings → Apps:** tampilkan "Connected apps" (WhaRa: connected / not connected, versi, protocol) supaya gampang debug.
8. **Demo mode** tetap jalan, dan jangan pakai data WhatsApp asli buat screenshot/README.

## Batasan

- UI, log, komentar, README tetap bahasa Inggris. Jangan copy kode GPL. Repo publik: jangan log isi pesan, nomor, atau foto.
- Jangan ubah perilaku notifikasi app lain.
- Dokumentasikan protokol di README (bagian baru "App bridge"), biar app lain bisa ikut nantinya.

## Cara ngetes tanpa nunggu WhaRa

Bikin script kecil `scripts/bridge-client.py` (Python, stdlib) yang connect ke socket, kirim `hello`, satu `notification` dummy (pakai nama/teks contoh, bukan data asli), lalu print setiap `action` yang diterima dan balas `result ok`. Contoh minimal:

```python
import json, os, socket
s = socket.socket(socket.AF_UNIX); s.connect(os.path.expanduser("~/Library/Application Support/Rynamic/bridge.sock"))
send = lambda o: s.sendall((json.dumps(o) + "\n").encode())
send({"type":"hello","protocol":1,"app":"WhaRa","bundleID":"com.whara.desktop","version":"dev","capabilities":["notify","open","reply","dismiss"]})
send({"type":"notification","id":"tag:demo","title":"Sample Friend","subtitle":"","body":"Hello from the bridge","date":None,"icon":None,"canReply":True})
for line in s.makefile():
    msg = json.loads(line); print(msg)
    if msg.get("type") == "action": send({"type":"result","requestId":msg["requestId"],"ok":True})
```

Selesai kalau: script itu bikin notif muncul di island, Open/Reply/Close di island tercetak sebagai `action` di script, `retract` menghapus notifnya, call dummy (`incoming` → `ongoing` → `ended`) muncul sebagai pill yang benar, dan Rynamic tetap normal kalau socket client putus di tengah jalan.
