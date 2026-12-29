# Kho Shopee: hướng dẫn cài và sử dụng

## 1. Cần chuẩn bị

- Tài khoản Vibe Host còn chỗ cho một website, khoảng 0,2 CPU và 512 MB RAM.
- Máy quét mã vạch loại giả lập bàn phím, đặt chế độ gửi Enter sau mỗi mã. Điện thoại cũng quét được bằng camera.

## 2. Cài trên Vibe Host

1. Tạo website từ repo GitHub này, nhánh `main`. Ứng dụng chạy ở cổng 3000.
2. Dữ liệu nằm ở `/app/data`. Thư mục này phải có trong danh sách dữ liệu bền của website, nếu không thì mỗi lần triển khai lại sẽ mất hết dữ liệu.
3. Trong phần biến môi trường, đặt `ADMIN_PASSWORD` (ít nhất 8 ký tự), đánh dấu là bí mật, rồi triển khai lại. Biến này chỉ dùng ở lần tạo tài khoản `admin` đầu tiên.
4. Mở `/healthz` phải thấy `ok`. Mở trang chủ, đăng nhập tên `admin` với mật khẩu đã đặt.

## 3. Thiết lập lần đầu

1. **Tài khoản** (bấm tên ở góc phải): tạo cho mỗi nhân viên một tài khoản, để lịch sử ghi đúng người quét.
2. **Nhập file > Hàng hóa và tồn kho**: nhập mã hàng, tên, mã vạch, tồn. Mã hàng phải trùng SKU phân loại trên Shopee, tách riêng từng màu và size.
3. **Hàng hóa**: hàng chưa có mã vạch thì bấm **In tem** (tem 50 x 30 mm) rồi dán lên hộp giày.
4. Tắt Unikey trên máy dùng để quét, vì bộ gõ tiếng Việt làm sai mã.

## 4. Quy trình hằng ngày

| Bước | Ai làm | Thao tác |
|---|---|---|
| Đơn về | Quản lý | Tải file đơn từ Kênh Người Bán, vào **Nhập file**, kiểm tra cột, bấm Nhập. In tem trên Shopee |
| Pick | Nhân viên | Quét mã trên tờ đơn, rồi quét từng món. Màn hình đỏ là sai hàng hoặc dư |
| Pack | Nhân viên | Đóng gói, dán tem của đúng đơn đó. Mỗi đơn để một rổ để không dán nhầm |
| Ship | Nhân viên | Quét tem trên hộp, xanh thì đưa shipper |
| Cuối ngày | Quản lý | **Phiếu kho > Giảm hàng đã giao**, xem lại, bấm **Chốt phiếu** |

**Nhập lại file đơn trước khi giao shipper.** Đơn khách vừa hủy sẽ bị chặn ở bước Ship. Ứng dụng chỉ biết đơn hủy từ file bạn nhập.

## 5. Hàng hoàn

1. **Báo hoàn:** mở đơn ở **Đơn hàng**, sửa số lượng nếu khách chỉ hoàn một phần, bấm **Báo hoàn**. Đơn Shopee báo hủy sau khi ship tự vào danh sách khi nhập lại file.
2. **Nhận hàng:** vào **Hàng hoàn**, quét tem kiện. Nếu tem hoàn có mã khác, nhập mã đơn hàng. Chọn Nguyên vẹn hoặc Hư hỏng rồi quét từng món.
3. **Thứ Hai hoặc thứ Ba:** **Phiếu kho > Cộng hàng hoàn**, bấm **Chốt phiếu**. Chỉ hàng nguyên vẹn được cộng lại. Phiếu ghi rõ từng món thuộc đơn nào.
4. **Đối soát:** xem món chưa về, về thiếu, quá hạn. Mặc định chờ trên 10 ngày là quá hạn, quản lý sửa được. Hàng mất đã được đền thì mở đơn, bấm **Đã đền bù**.

## 6. Tồn kho

Tồn trong ứng dụng chỉ đổi khi chốt phiếu, nhập file hàng hóa hoặc sửa tay. Ứng dụng không nối với phần mềm bán hàng của bạn. Nếu bạn còn bán ở kênh khác, hãy nhập lại file tồn trước khi chốt phiếu, rồi dùng cột **Tồn sau** để làm phiếu kiểm kho trên phần mềm đó.

## 7. Sao lưu và khôi phục

Mỗi ngày ứng dụng tự lưu một bản, giữ 30 bản gần nhất, nằm cùng ổ với dữ liệu gốc trên host. Vì vậy cần thêm bản lưu ở máy khác:

    python tools/tai_sao_luu.py https://DIA-CHI-WEB THU_MUC_LUU

Thư mục lưu phải có file `khoa-tai.txt` chứa khóa tải. Không đưa file này lên GitHub: ai có khóa thì tải được toàn bộ dữ liệu. Công cụ kiểm tra bản vừa tải và giữ 26 bản gần nhất.

Khôi phục: thay `/app/data/kho.db` bằng bản đã lưu khi ứng dụng đang dừng, và xóa `kho.db-wal`, `kho.db-shm`. Dữ liệu sau thời điểm sao lưu sẽ mất. Việc này cần truy cập ổ dữ liệu trên host, hãy nhờ hỗ trợ Vibe Host.

## 8. Cập nhật và xử lý lỗi

Cập nhật: đẩy mã mới lên nhánh `main` rồi triển khai lại trên Vibe Host.

| Hiện tượng | Cách xử lý |
|---|---|
| Đăng nhập đúng nhưng bị đưa về trang đăng nhập | Trang đang chạy http. Hãy dùng https. Chỉ khi chạy thử mới đặt `COOKIE_SECURE=0` |
| Chưa đăng nhập được lần đầu | Xem nhật ký chạy trên Vibe Host. Nếu có dòng "CHƯA CÓ TÀI KHOẢN ADMIN" thì đặt `ADMIN_PASSWORD` rồi triển khai lại |
| Quét không ăn | Bấm vào ô quét, tắt Unikey, kiểm tra máy quét có gửi Enter |
| Báo "Không có đơn nào mang mã…" | Đơn chưa nhập, hoặc file nhập lúc Shopee chưa cấp mã vận đơn. Nhập lại file mới |
| Quên mật khẩu nhân viên | Quản lý đặt lại ở **Tài khoản** |
