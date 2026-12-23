# Data Model & Field Constraints: CMIS & ChamCongBox Ecosystem

Tài liệu này định nghĩa các thực thể chuẩn và ràng buộc trường dữ liệu trong `Server_TrungTam/cardreader-central-server.js` (`cardreader-central-db.json`).

## 1. `Province` (`db.provinces`)
Đại diện cho Tỉnh / Thành phố trực thuộc Trung ương (34 đơn vị chuẩn hoặc đơn vị mở rộng).

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `Province.id` | `string` | Required | Khóa duy nhất (`pr_vn_<maTinh>` hoặc `pr_<hex>`), tối đa `48` ký tự. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.provinces`) |
| `Province.name` | `string` | Required | Chuỗi đã cắt khoảng trắng `cleanStr(..., 200)`, không rỗng (`length >= 1`). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.provinces`) |
| `Province.code` | `string` | Optional (`""`) | Mã viết tắt Tỉnh/Thành (`cleanStr(..., 200)`, VD: `HN`, `TH`, `BN`). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.provinces`) |

## 2. `Ward` (`db.wards`)
Đại diện cho Phường / Xã / Đặc khu trực thuộc một `Province` (3.321 đơn vị chuẩn).

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `Ward.id` | `string` | Required | Khóa duy nhất (`wa_vn_<maXa>` hoặc `wa_<hex>`), tối đa `48` ký tự. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.wards`) |
| `Ward.provinceId` | `string` | Required | Tham chiếu khóa ngoại tới `Province.id` tồn tại trong `db.provinces`. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.wards`) |
| `Ward.name` | `string` | Required | Tên Phường/Xã (`cleanStr(..., 200)`), không rỗng. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.wards`) |

## 3. `School` (`db.schools`)
Đại diện cho Trường học / Hệ thống trường liên cấp / Cơ quan chủ quản **độc lập địa giới** (`parent: null`), có thể sở hữu nhiều `Branch` ở nhiều Tỉnh/Thành hoặc Phường/Xã khác nhau.

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `School.id` | `string` | Required | Khóa duy nhất (`sc_<hex>`), tối đa `48` ký tự. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.schools`) |
| `School.name` | `string` | Required | Tên Trường / Hệ thống Trường (`cleanStr(..., 200)`), không rỗng. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.schools`) |
| `School.code` | `string` | Optional (`""`) | Mã viết tắt trường (`cleanStr(..., 200)`), tự sinh từ `guessSchoolShortCode` nếu trống. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.schools`) |
| `School.wardId` | `string` | Optional (`""`) | Xã/Phường trụ sở tham chiếu tùy chọn (`""` hợp lệ cho Trường đa tỉnh; tự cập nhật sang `Branch.wardId` còn hoạt động khi xóa/chuyển địa bàn cũ). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.schools`) |

## 4. `Branch` (`db.branches`)
Đại diện cho Phân hiệu / Cơ sở / Điểm trường vật lý nơi lắp đặt TV Box.

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `Branch.id` | `string` | Required | Khóa duy nhất (`br_<hex>`), tối đa `48` ký tự. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |
| `Branch.schoolId` | `string` | Required | Tham chiếu bắt buộc tới `School.id` tồn tại trong `db.schools`. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |
| `Branch.wardId` | `string` | Required (effective) | Tham chiếu tới `Ward.id` nơi đặt vật lý của Phân hiệu (hỗ trợ đa Xã / đa Tỉnh độc lập với `School.wardId`). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |
| `Branch.name` | `string` | Required | Tên Phân hiệu (`cleanStr(..., 200)`), không rỗng. | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |
| `Branch.lat` | `number \| null` | Nullable | Vĩ độ GPS hợp lệ (`cleanOptNum`, `-90..90` hoặc `null`, tự điền tâm Tỉnh nếu trống). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |
| `Branch.lng` | `number \| null` | Nullable | Kinh độ GPS hợp lệ (`cleanOptNum`, `-180..180` hoặc `null`, tự điền tâm Tỉnh nếu trống). | `cardreader-central-server.js` (`CMIS_UNIT_DEFS.branches`) |

## 5. `Device` (`db.devices[deviceId]`)
Đại diện cho một thiết bị Android TV Box trong hệ thống (`TV_BOX` hoặc `PALUZZ_BOX`).

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `Device.deviceId` | `string` | Required | Định danh thiết bị duy nhất (`4..80` ký tự an toàn). | `cardreader-central-server.js` (`ensureDeviceRecord`) |
| `Device.seqNum` | `integer` | Required | Số thứ tự cố định gắn vĩnh viễn với Box (`1..N`, hiển thị `ID 001..5000`), tra cứu `O(1)` qua `deviceBySeqIndex`. | `cardreader-central-server.js` (`allocateDeviceShortId`) |
| `Device.deviceCategory` | `enum` | Required | Chỉ nhận `"TV_BOX"` (`cardreader`) hoặc `"PALUZZ_BOX"` (`paluzz`). | `cardreader-central-server.js` (`normalizeDeviceCategory`) |
| `Device.deviceToken` | `string` | Required | Khóa xác thực thiết bị; trên đĩa BẮT BUỘC mã hóa AES-256-GCM (`enc:gcm1:...`). | `cardreader-central-server.js` (`encryptSecretAtRest`) |
| `Device.branchId` | `string` | Optional (`""`) | Tham chiếu tới `Branch.id` (`""` khi Box đang ở kho chờ gán). | `cardreader-central-server.js` (`resolveDeviceBranchChain`) |

## 6. `User` (`db.users`)
Đại diện cho tài khoản Quản trị / Kỹ thuật / Giám sát đăng nhập Web Tổng.

| Field (`Entity.field`) | Type | Required / Nullable | Constraints & Validation | Canonical Source |
|---|---|---|---|---|
| `User.username` | `string` | Required | Tên đăng nhập duy nhất (chữ thường/số/`_.-`, `3..48` ký tự). | `cardreader-central-server.js` (`/api/users`) |
| `User.role` | `enum` | Required | Một trong `"admin"`, `"operator"`, `"viewer"`. | `cardreader-central-server.js` (`CMIS_ROLE_RANK`) |
| `User.provinceIds` | `string[]` | Required | Mảng `Province.id` được phân quyền (`[]` = phạm vi Toàn quốc). | `cardreader-central-server.js` (`isDeviceInUserScope`) |
| `User.totpSecret` | `string` | Optional (`""`) | Khóa TOTP Base32; trên đĩa BẮT BUỘC mã hóa AES-256-GCM (`enc:gcm1:...`). | `cardreader-central-server.js` (`serializeDbForDisk`) |
