# AI Kỳ Binh — trạm KataGo cho web Lão Binh · Lớp Cờ Vây

Trạm này chạy KataGo trên máy chủ miễn phí của GitHub Actions. Repo để công khai thì GitHub cho dùng máy 4 nhân CPU, không giới hạn phút. Sau đó trạm nối vào web https://laobinh-go.laobinh79.workers.dev để làm 3 việc:

| Việc | Cách làm |
|---|---|
| **Đánh cờ 15k → 5d** | Bốc nước theo `humanPolicy` (mạng Human SL của KataGo). Bot đánh như người thật ở đúng trình đó, gần như trả lời tức thì. |
| **Đánh dấu quân chết** | Dựa vào `ownership` của mạng KataGo thường, khi đếm đất. |
| **Phân tích ván** | Tính tỉ lệ thắng sau từng nước để vẽ biểu đồ và tìm nước hỏng. |

Repo này **không chứa mật khẩu nào**. Mã nối vào web (`BOT_SECRET`) nằm trong GitHub Secrets.

## Cài đặt (làm 1 lần)

1. Vào **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `BOT_SECRET`
   - Value: đúng chuỗi đã đặt trong Cloudflare.
2. Kiểm tra KataGo chạy được: vào tab **Actions**, chọn **AI Kỳ Binh**, bấm **Run workflow**, tích ô **selftest**, rồi bấm **Run**. Khoảng 2–4 phút sau sẽ có dòng `✅ TỰ KIỂM TRA THÀNH CÔNG`.

Từ đó, mỗi khi học viên bấm **⚡ Gọi AI** trên web, workflow tự chạy. Sau khoảng 1 phút AI sẵn sàng. Không ai dùng trong 20 phút thì AI tự nghỉ.

## Chạy trên laptop của thầy (tuỳ chọn)

Cần cài Node 22 trở lên. Mở file `chay_tren_laptop.bat` rồi nhập `BOT_SECRET`. Lần chạy đầu tiên sẽ tải KataGo và mạng nơ-ron, khoảng 200MB.

## Kỹ thuật

- `bot.js`: tải KataGo (bản Eigen AVX2) cùng 3 mạng nơ-ron rồi chạy 3 tiến trình KataGo:
  - **lionffen b6c64** (siêu nhỏ, chỉ cho bàn 19): quân chết, phân tích, bỏ lượt / xin thua — rất nhanh trên CPU;
  - **b18c384nbt-uec** (mạng lớn): việc tương tự cho bàn 9 và 13 (ít lượt tìm hơn), hoặc thay lionffen nếu không tải được;
  - **b18c384nbt-humanv0** (mạng người): mỗi nước chỉ tính 1 lần để biết người ở trình độ đó hay đi đâu.

  Trạm nối vào web bằng WebSocket và tự nối lại khi mất mạng.
- `lib/select.js`: cách chọn nước. `humanSLProfile` và `ignorePreRootHistory=false` được đặt trong `overrideSettings`. Bot không bao giờ tự bốc nước "pass". Bot chỉ bỏ lượt khi nước tốt nhất là pass sau ít nhất 50 lượt tìm, và đối thủ đã pass hoặc ván đã muộn. Bot xin thua khi tỉ lệ thắng dưới 3% và thua nhiều mục.
- `npm test`: kiểm thử phần chọn nước, không cần KataGo.

## AI dựng đáp án bài tập (workflow "AI dựng đáp án bài tập")

`tsumego/run.js` lấy danh sách bài từ web (cần `BOT_SECRET`), dùng KataGo (mạng lionffen, nhanh trên CPU) để:

- đặt **khung tsumego** quanh vùng bài (`tsumego/frame.js`, theo ý tưởng Lizgoban/KaTrain) để tỉ lệ thắng phản ánh đúng sống/chết;
- dựng **cây đáp án** (`tsumego/solver.js`): mọi nước đầu máy xác nhận là đúng, máy chống cự 1–2 cách mạnh nhất,
  học viên đáp tiếp tới khi bài ngã ngũ; các nước sai hay gặp kèm nước bẻ;
- ước **độ khó** bằng mạng người (Human SL) ở 9 trình từ 20k tới 9d, trộn với độ khó theo sách (lệch tối đa ±4 bậc).

Bài sách đã có đường đi đầy đủ và bài thu quan giữ nguyên đáp án sách (chỉ ước độ khó). Bài máy không xác nhận được
(cướp, khung không phù hợp, máy không đồng ý với sách) cũng giữ đáp án sách.

Chạy: bấm nút trong trang Quản trị → Bài tập, hoặc đẩy `tsumego/trigger.txt` (`limit=…`, `shards=…`).
20 máy chạy song song, mỗi máy tối đa 5,5 giờ; bài đã xong không làm lại. Log chỉ in số liệu tổng, không in nội dung đề.
