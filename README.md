# GeminiPulse — Multi-Account Google Token Tracker & Dual-Protocol AI Proxy

Ứng dụng theo dõi chính xác 100% lượng token real-time cho **nhiều tài khoản Google & nhiều API Key** cùng lúc, tích hợp **API Proxy hai chuẩn** (Gemini Native + OpenAI-Compatible), tự xoay vòng Key Pool, **Auto-Failover khi dính lỗi 429**, mã hóa **AES-256-GCM**, quy đổi chi phí **USD / VND**, xác thực **Firebase Auth (Google Sign-In)** và lưu trữ bền vững trên **Cloud Firestore**.

## Tính năng nổi bật

- **Dual-Protocol API Proxy:**
  - **Gemini Native:** `/v1beta/models/:model:generateContent` & `:streamGenerateContent` (hỗ trợ đầy đủ Streaming SSE).
  - **OpenAI-Compatible:** `/v1/chat/completions` & `/v1/models` — cắm trực tiếp vào Cursor, Cline, OpenWebUI, LangChain, n8n...
- **Đo đầy đủ mọi loại Token mới nhất:** Tách rõ `Input`, `Cached Input`, `Output` và `Thinking Tokens` (Gemini 2.5+).
- **Quản lý Đa tài khoản & Key Pool thông minh:**
  - Phân loại Free Tier / Paid Tier, tính tiền thực tế và phần chi phí tiết kiệm được từ Free Tier.
  - Tạo **Virtual Key** riêng cho từng ứng dụng với chế độ **Pinned** (cố định 1 tài khoản/key) hoặc **Pool** (Round-Robin / Least-Used / Priority) kèm **Auto-Failover 429 + Cooldown**.
- **Bảo mật Cloud:** Đăng nhập bằng Google (Firebase Auth), cô lập dữ liệu theo `ownerId` với Firestore Security Rules kiểm định 5/5, toàn bộ Google API Key được mã hóa AES-256-GCM ở tầng server-only.
- **Web Dashboard & Floating Widget:** Biểu đồ xu hướng Token & Chi phí USD/VND, lọc chéo theo Model/Tài khoản, Live Request Inspector, xuất báo cáo `CSV`/`JSON`, Playground kiểm thử Proxy, ước tính chi phí và chế độ Widget gọn (`/?mode=widget`).

## Phát triển & Triển khai

### Yêu cầu
- Node.js `>= 22`

### Cài đặt & Build cục bộ
```bash
npm install
npm run build
npm start
```

### Phát triển (Hot-Reload)
```bash
npm run dev
```

### Triển khai lên Google Cloud Run
Đảm bảo đã có `firebase-applet-config.json` và đã release `firestore.rules`, sau đó chạy:
```bash
npm install && npm run build
```
và deploy bằng `gcloud alpha run deploy` với `--source . --no-build --base-image=nodejs22 --run-upload`.
