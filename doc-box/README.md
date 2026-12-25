# 서류 보관함 (안드로이드 앱)

자주 쓰는 사진과 서류 사본을 주제별로 모아 두고 공유, 복사, 다운로드로 바로 꺼내는 앱입니다.
다른 앱이나 사이트의 파일 첨부 창에도 "보관함"이 나옵니다. 안드로이드 13 이상에서 돕니다.

## 지키는 것

- **인터넷 권한이 없습니다.** 앱이 스스로 서류를 밖으로 보낼 길이 없습니다.
- 목록과 파일은 모두 AES-256-GCM으로 암호화해 앱 전용 공간에 둡니다. 열쇠는 폰의 키 저장소가 잠급니다.
- 앱을 떠난 지 1분이 지나면 잠기고, 지문이나 폰 잠금으로 엽니다. 지문은 화면을 여는 자물쇠이고, 파일 열쇠를 지문에 묶지는 않았습니다(지문을 바꿔도 서류를 잃지 않습니다).
- 앱을 지우면 서류도 지워집니다. 폰을 바꿀 때는 앱 안의 "백업 파일 만들기"를 씁니다.
- 이 저장소는 공개입니다. 실제 서류나 서명 열쇠를 올리지 않습니다.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `assets/app.js`, `app.css` | 화면 전부. 폰 기능은 `Native`로만 부릅니다 |
| `MainActivity.kt` | 화면에 파일을 주고 지문, 공유, 클립보드, 다운로드, 백업을 맡음 |
| `Vault.kt`, `Seal.kt`, `KeyWrap.kt` | 목록과 암호화 |
| `Pictures.kt` | 파일 종류 알아보기, HEIC·WebP를 JPG로 바꾸기, PDF 쪽 그리기 |
| `Backup.kt` | 비밀번호로 잠근 백업 파일 |
| `PickerProvider.kt`, `UnlockActivity.kt` | 다른 앱의 첨부 창에 보관함 보이기 |
| `HandoutProvider.kt` | 공유하거나 붙여넣을 파일 하나를 건네기 |

## 시험과 빌드

```
./gradlew :app:testDebugUnitTest              # 암호화, 목록, 백업, 첨부 창
node test/ui.js                               # 화면 (playwright 필요)
./gradlew :app:connectedDebugAndroidTest      # 폰이나 에뮬레이터를 연결했을 때
DOCBOX_SIGNING=/경로/signing.properties ./gradlew :app:assembleRelease
```

같은 서명 열쇠로 만들어야 서류를 둔 채 새 판으로 올라갑니다. 새 판마다 `versionCode`를 올립니다.
열쇠는 이 프로젝트의 공유 폴더 `doc-box/signing/`에 있습니다.
