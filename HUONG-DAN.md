# Kho Shopee: hướng dẫn cài và sử dụng

## 1. Cần chuẩn bị

- Tài khoản Vibe Host còn chỗ cho một website, khoảng 0,2 CPU và 512 MB RAM.
- Máy quét mã vạch loại giả lập bàn phím, đặt chế độ gửi Enter sau mỗi mã. Điện thoại quét được bằng camera: mở trang bằng Chrome hoặc Safari, đăng nhập, chạm vào nút hình của mục cần làm. Số đỏ trên nút là số việc đang chờ; mũi tên ở góc trái để quay về. Vào Pick & Pack, Ship hay Hàng hoàn thì camera tự bật (lần đầu bấm cho phép dùng camera), thấy mã vạch hoặc mã QR là tự nhận và chuyển bước. Bấm **Tắt** thì camera không tự bật nữa, bấm **Camera** để bật lại; **Gõ mã** để nhập tay. Món thứ hai cùng mã: đưa máy ra khỏi mã khoảng 2 giây rồi quét lại.

## 2. Cài trên Vibe Host

1. Tạo website từ repo GitHub này, nhánh `main`. Ứng dụng chạy ở cổng 3000.
2. Dữ liệu nằm ở `/app/data`. Thư mục này phải có trong danh sách dữ liệu bền của website, nếu không thì mỗi lần triển khai lại sẽ mất hết dữ liệu.
3. Trong phần biến môi trường, đặt `ADMIN_PASSWORD` (ít nhất 8 ký tự), đánh dấu là bí mật, rồi triển khai lại. Biến này chỉ dùng ở lần tạo tài khoản `admin` đầu tiên.
4. Mở `/healthz` phải thấy `ok`. Mở trang chủ, đăng nhập tên `admin` với mật khẩu đã đặt.

## 3. Thiết lập lần đầu

1. **Tài khoản** (bấm tên ở góc phải): tạo cho mỗi nhân viên một tài khoản, để lịch sử ghi đúng người quét.
2. **Hàng hóa > Nhập từ file KiotViet**: nhập mã hàng, tên, mã vạch. Chỉ làm một lần. Sau đó hàng mới tự vào mỗi đêm khoảng 3 giờ 40 sáng, dòng đầu trang Hàng hóa ghi lần gần nhất; chỉ nhập lại file khi cần hàng mới ngay trong ngày.
3. **Hàng hóa**: hàng chưa có mã vạch thì bấm **In tem** (tem 50 x 30 mm) rồi dán lên hộp giày.
4. Tắt Unikey trên máy dùng để quét, vì bộ gõ tiếng Việt làm sai mã.

## 4. Quy trình hằng ngày (không cần file Shopee)

| Bước | Ai làm | Thao tác |
|---|---|---|
| Pick | Nhân viên | Lấy hàng theo tờ đơn in từ Shopee |
| Pack | Nhân viên | Vào **Pick & Pack**, quét mã đơn trên tờ in, quét từng món cho vào hộp, rồi quét lại mã đơn để kết thúc. Dán tem của đúng đơn đó |
| Ship | Nhân viên | Quét tem trên hộp, xanh thì đưa shipper. Hãy quét **cùng một mã** với lúc đóng gói |
| Cuối ngày | Quản lý | **Phiếu kho > Giảm hàng đã giao**: in hoặc tải Excel để kiểm tra, trừ kho trên KiotViet, rồi bấm **Chốt phiếu**. Xem trên máy tính thì dưới mỗi mã hàng có mã vạch để quét thẳng vào phiếu xuất hủy của KiotViet, khỏi gõ tay; phiếu đã chốt và phiếu in cũng có. Hàng chuyển vào **Kho phụ** |

Phần mềm không biết trong đơn Shopee có món gì, nên **không báo được khi đóng sai hàng**. Nhân viên phải đối chiếu với tờ in. File đầu tuần chỉ phát hiện đơn lệch số món.

Phần mềm cũng không biết đơn nào khách vừa hủy. Trước khi giao shipper, hãy xem đơn hủy trên Shopee. Quản lý bấm **Hủy đơn** trong **Đơn hàng** thì đơn đó bị chặn ở bước Ship.

## 5. Kho phụ, hàng hoàn và việc đầu tuần

Kho phụ là hàng đã trừ trên KiotViet nhưng chưa biết kết quả giao.

| Việc | Kho phụ | KiotViet |
|---|---|---|
| Chốt phiếu giảm hàng đã giao | Cộng vào | Trừ theo phiếu |
| Shopee báo **Hoàn thành** (file đầu tuần) | Trừ ra | Không đổi |
| Quét nhận hàng hoàn | Trừ ra | Cộng theo phiếu thứ Hai |
| Shopee báo hoàn, hủy hoặc giao không thành công nhưng hàng chưa về | Giữ lại, ghi "Chờ hoàn về" | Không đổi |
| Bấm **Đã đền bù** | Trừ ra | Không đổi |

Đơn Shopee ghi "Đã giao" vẫn nằm trong kho phụ, vì khách còn trả hàng được. Đơn chỉ ra khi chuyển sang "Hoàn thành".

1. **Khi kiện hoàn về:** vào **Hàng hoàn**, quét mã đơn một lần là nhận đủ cả kiện. Mở kiện kiểm tra, thiếu hoặc hư món nào thì sửa số rồi bấm **Lưu số vừa sửa**. Nếu tem hoàn có mã khác thì gõ mã đơn hàng.
2. **Thứ Hai:** quản lý vào **Đầu tuần**, nhập file đơn Shopee. Chọn khoảng ngày đủ dài để có cả các đơn còn trong kho phụ.
3. Mở **Phiếu kho > Cộng hàng hoàn**, cộng kho trên KiotViet rồi bấm **Chốt phiếu**. Chỉ hàng nguyên vẹn được cộng lại.
4. **Đối soát:** xem món hoàn chưa về, về thiếu, quá hạn. Mặc định chờ trên 10 ngày là quá hạn. Hàng mất đã được đền thì mở đơn, bấm **Đã đền bù**.

## 6. Tồn kho

Phần mềm không giữ tồn kho chính và không nối với KiotViet. Phiếu chỉ ghi số cần trừ hoặc cộng, quản lý làm phiếu kiểm kho trên KiotViet bằng tay.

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
| Camera điện thoại không nhận mã | Đưa mã vào giữa khung trắng, để mã chiếm hơn nửa bề ngang, giữ yên cho nét. Mã nhỏ thì bấm Phóng to, chỗ tối thì bấm Đèn (nếu máy có hai nút này) |
| Báo "CHƯA ĐÓNG GÓI" ở bước Ship | Đơn chưa quét ở Pick & Pack, hoặc lúc đóng gói quét mã đơn còn lúc ship quét mã vận đơn. Quét lại đúng mã đã dùng |
| Báo "MÃ LẠ" | Mã chưa có trong Hàng hóa. Hàng tạo trên KiotViet hôm nay thì sáng mai mới tự vào; cần ngay thì nhập lại file KiotViet, hoặc bấm nút thêm nếu chắc là đúng hàng |
| Quên mật khẩu nhân viên | Quản lý đặt lại ở **Tài khoản** |
