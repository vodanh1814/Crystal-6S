# Quy trình Phát triển, Kiểm thử & Triển khai Dự án Crystal 5S Audit

Dự án áp dụng luồng **Orchestrator mặc định của Antigravity** (2 pha Planner ↔ Executor trong cùng một hội thoại), kết hợp chuẩn kiểm thử **0 lỗi** và cổng phê duyệt xuất bản của Crystal 5S Audit.

---

## 🤖 Kiến trúc Orchestrator Mặc Định (Antigravity Native Orchestrator)

Không sử dụng custom subagent giả lập tên model (`.agents/agents/*.md`). Mọi tác vụ vận hành trực tiếp trên cơ chế **Orchestrator mặc định của Antigravity**:

1. **Planner (Orchestrator Model — mặc định `Gemini 4 Neon`, có thể tùy chỉnh trong *Settings → Models → Orchestrator Settings*)**:
   - Mở đầu ở chế độ **chỉ đọc**: khảo sát mã nguồn, giải quyết điểm mơ hồ, chốt thiết kế và lập kế hoạch triển khai cụ thể kèm điều kiện hoàn trả (*Re-plan if*).
   - Trả lời trực tiếp đối với câu hỏi thuần túy, giải thích hoặc review mà không cần chỉnh sửa file.
   - Tự động tiếp nhận lại quyền kiểm soát để **Review / Sửa kế hoạch** khi Executor gặp lỗi lặp lại, hành vi thực tế khác dự kiến, cần quyết định mới hoặc người dùng gửi yêu cầu giữa chừng.
2. **Executor Model (mặc định `Gemini 4 Hydrogen`)**:
   - Tự động nhận bàn giao từ Planner ngay trong cùng một hội thoại để tìm kiếm, viết/chỉnh sửa mã nguồn, chạy build và thực thi bộ kiểm thử tự động theo đúng kế hoạch.
   - Giữ nguyên các comment / docstring không liên quan và hoàn trả lại Planner ngay khi phát sinh tình huống vượt phạm vi kế hoạch.
3. **Built-in Subagents (tùy chọn khi thực sự cần)**:
   - Chỉ sử dụng các subagent tích hợp sẵn của Antigravity (`research`, `browser`, `image-generator`, `self`) khi tác vụ cần nghiên cứu sâu tách biệt ngữ cảnh, kiểm thử giao diện trình duyệt hoặc tạo ảnh.

---

## 📌 Quy trình Làm việc Chuẩn (Orchestrator Workflow)

### Giai đoạn 1: Lập kế hoạch (Planning — Planner)
- Khảo sát mã nguồn chỉ đọc, xác định nguyên nhân gốc (root cause) hoặc thiết kế giải pháp phù hợp với kiến trúc dự án.
- **Tự động bàn giao** kế hoạch cho Executor thực thi ngay đối với các yêu cầu thông thường, rõ ràng theo đúng hành vi mặc định của Antigravity Orchestrator.
- **Chỉ dừng chờ người dùng duyệt kế hoạch trước khi sửa code** khi:
  - Người dùng yêu cầu rõ ràng (ví dụ: *"lập plan trước"*, hoặc dùng lệnh `/plan`), HOẶC
  - Tác vụ có thay đổi kiến trúc lớn, phá vỡ tương thích ngược, hoặc có nhiều phương án với đánh đổi đáng kể cần người dùng chọn.

### Giai đoạn 2: Triển khai (Execution — Executor)
- Thực hiện chính xác các bước trong kế hoạch trên đúng phạm vi file đã định.
- Đảm bảo tính toàn vẹn mã nguồn, giữ nguyên các comment / docstring và các thay đổi cục bộ không liên quan.

### Giai đoạn 3: Review & Kiểm thử Tự động (0 lỗi)
- Planner kiểm tra chéo kết quả (khi cần review/escalate) và bắt buộc xác minh toàn bộ bộ kiểm thử đạt chuẩn **0 lỗi**:
  - `npm test`: Pass 100% tất cả các test suites.
  - `npm run typecheck`: 0 lỗi (`tsc -b`).
  - `npm run build`: Build thành công cả Worker và Client bundle.
  - `npm run build:exe`: Biên dịch lại file EXE độc lập nếu có sửa đổi bundle hoặc scripts triển khai.
- Tổng hợp kết quả kiểm thử ngắn gọn, rõ ràng bằng tiếng Việt cho người dùng.

### Giai đoạn 4: Cổng Duyệt Xuất Bản & Phát Hành (Git & Cloudflare Deploy)
- **DỪNG LẠI và CHỜ lệnh phê duyệt của người dùng trước khi commit, push Git hoặc deploy**.
- ⚠️ **TUYỆT ĐỐI KHÔNG tự ý `git commit`, `git push` hay `npm run deploy` khi chưa có sự đồng ý của người dùng.**
- Khi người dùng duyệt xuất bản, Executor thực hiện trọn bộ quy trình release:
  1. **Nâng phiên bản (`version`)** đồng bộ trong cả `package.json` và `src/version.ts` (`APP_VERSION`, `APP_RELEASE_DATE`) theo chuẩn Semantic Versioning (Patch, Minor hoặc Major).
  2. **Cập nhật `CHANGELOG.md`**: Ghi rõ số phiên bản mới, ngày phát hành và chi tiết các mục Fixed / Added / Changed.
  3. **Cập nhật `README.md`**: Cập nhật phiên bản hiện tại và tóm tắt các điểm nổi bật của phiên bản mới.
  4. **Tái đóng gói file EXE**: Chạy `npm run build:exe` để nhúng mã nguồn mới vào `Crystal_5S_Setup.exe`.
  5. **Git Commit & Tag**: Tạo git commit với commit message chuẩn mực và tạo git annotated tag (`git tag -a vX.Y.Z -m "..."`).
  6. **Git Push**: Đẩy mã nguồn và tag lên remote repository (`git push origin main --tags`).
  7. **Cloudflare Deploy**: Chạy `npm run deploy` để đồng bộ phiên bản mới lên Cloudflare Workers Production.
