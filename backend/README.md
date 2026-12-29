# Backend setup

Java 17, Spring Boot 4.1.1, PostgreSQL, Gradle을 사용합니다. DataGrip은 DB 접속 도구이며 서버는 별도로 실행돼 있어야 합니다.

## 새 환경 구성

서류 인식에는 [백엔드 OCR 엔진](document-ocr/read.mjs)을 사용합니다. Node.js 22 이상과 한글 글꼴을 준비하고 `backend`에서 `npm ci --prefix document-ocr`를 실행합니다. 별도 배포 경로를 사용할 경우 `app.document.ocr-script`에 `read.mjs`의 절대 경로를 지정합니다. 마루 AI 서버를 실행하지 않아도 문자를 읽고 마스킹할 수 있습니다.

1. PostgreSQL에서 `moaon_user` 로그인 역할과 `moaon` 데이터베이스를 만듭니다. 비밀번호는 명령줄에 적지 말고 프롬프트에서 설정합니다.
2. `moaon_user`가 소유한 빈 DB에 [schema.sql](database/postgresql/schema.sql)을 한 번 적용합니다. 서류 보관, 관리자, 도보 거리 테이블을 포함해 31개 테이블을 생성합니다. 계정과 샘플 데이터는 포함하지 않습니다. 새 설치에는 날짜별 SQL을 추가로 실행하지 않습니다.
3. `.env.example`을 `.env`로 복사하고 `DB_PASSWORD`와 `JWT_SECRET`을 채웁니다. `JWT_SECRET`은 무작위 32바이트 이상의 Base64 값이어야 합니다. `.env`는 Git에 추가하지 않습니다.

```powershell
createuser -U postgres --pwprompt moaon_user
createdb -U postgres -O moaon_user moaon
psql -X -h localhost -U moaon_user -d moaon -v ON_ERROR_STOP=1 -1 -f database/postgresql/schema.sql
Copy-Item .env.example .env
.\gradlew.bat bootRun
```

JWT 서명 키는 로컬 PowerShell에서 `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`로 생성하고 `.env`의 `JWT_SECRET`에 입력합니다. 비밀번호나 키를 코드와 Git에 넣지 않습니다.

관리자 로그인이 필요하면 아래 명령으로 관리자 아이디와 초기 비밀번호를 입력합니다. 아이디는 영문·숫자·밑줄·하이픈 3~40자이며 대소문자를 구분하지 않습니다. 비밀번호는 12자 이상, 문장부호나 기호 1개 이상이며 UTF-8 기준 최대 72바이트입니다. 관리자 계정이 이미 있으면 발급을 중단합니다. 기존 이메일형 관리자 아이디도 로그인할 수 있습니다. 기존 DB에서 `admin_accounts` 테이블이 없을 때만 [관리자 테이블 생성 SQL](database/postgresql/20261208_create_admin_account.sql)을 먼저 적용합니다.

```powershell
.\Initialize-Admin.ps1
```

관리자 페이지는 `/admin`, 일반 회원은 기존 로그인 화면을 사용합니다. 관리자는 별도 계정이며 일반 회원 토큰으로 관리자 API에 접근할 수 없습니다. 관리자 토큰은 프런트 메모리에만 보관되어 새로고침 시 다시 로그인합니다.

## 기존 DB 유지 또는 초기화

데이터를 유지하려면 현재 스키마를 확인한 뒤 누락된 날짜별 변경 SQL만 적용합니다. 변경 파일은 자동 실행되지 않습니다. 서류 마이그레이션 여부는 [서류 보관 구조](../docs/database/README.md)를 참조하세요.

**개발 DB 전체 초기화 시 회원, 관리자, 서류, 지역, 정책, 도보 거리 등 프로젝트의 모든 데이터가 삭제됩니다.** DB 이름과 접속 역할은 유지됩니다. 작업 중인 서버를 종료하고 연결 대상을 확인하세요. 아래 명령은 PostgreSQL 19 클라이언트와 PowerShell을 사용하며 `backend`에서 실행합니다. 백업은 저장소 밖에 보관합니다.

```powershell
$backup = Join-Path $HOME ("moaon-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".dump")
pg_dump -h localhost -U moaon_user -d moaon -Fc -f $backup
if ($LASTEXITCODE -ne 0) { throw "백업 실패" }
pg_restore --list $backup | Out-Null
if ($LASTEXITCODE -ne 0) { throw "백업 목록 확인 실패" }
psql -X -h localhost -U moaon_user -d moaon -v confirm_reset=moaon -f database/postgresql/reset.sql
if ($LASTEXITCODE -ne 0) { throw "초기화 실패" }
```

[reset.sql](database/postgresql/reset.sql)은 psql 전용입니다. `confirm_reset`과 연결한 DB 이름이 같아야 실행됩니다. 지정한 프로젝트 테이블을 삭제한 뒤 같은 트랜잭션 안에서 `schema.sql`을 불러옵니다. 다른 객체가 해당 테이블에 의존하거나 재생성에 실패하면 전체 작업을 롤백합니다. 초기화 후 관리자 계정과 필요한 서비스 데이터는 별도로 다시 준비합니다.

백업 내용을 확인하려면 별도의 빈 DB에 복원합니다. 아래 예시의 `$backup`은 위에서 만든 백업 경로입니다.

```powershell
createdb -h localhost -U postgres -O moaon_user moaon_restore
if ($LASTEXITCODE -ne 0) { throw "복원용 DB 생성 실패" }
pg_restore -h localhost -U moaon_user -d moaon_restore --single-transaction $backup
```

## 테스트

테스트는 `.env`를 자동으로 읽지 않을 수 있으므로 같은 PowerShell 프로세스의 환경변수로 로드합니다. 값은 출력하지 않습니다.

```powershell
Get-Content .env | ForEach-Object {
    if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim('"'), 'Process')
    }
}
.\gradlew.bat test
```

Hibernate는 `ddl-auto=validate`로 실제 스키마를 확인하며 테이블을 자동 생성·수정하지 않습니다. 통합 테스트의 DB 변경은 트랜잭션으로 롤백합니다.

## 저장 경로와 제한

- DB 회원의 `/api/my/state`는 JPA `user_states` JSONB에 저장하고, 매핑 가능한 항목은 각 도메인 테이블에도 저장합니다. 기존 로컬 JSON은 대체 조회 경로로 남겨 두었습니다.
- 추천·관심 지역·희망 지역·저장 정책의 관계형 저장은 대응하는 지역·정책 기준 행이 있을 때만 수행합니다. 현재 기준 데이터 적재는 별도 작업입니다.
- 신규 서류는 사용자 확인 후 마스킹 PDF와 검증된 추출 정보를 `document_reviews`에 저장합니다. 업로드한 원본은 영구 저장하지 않습니다.
- 기존 JSON 데이터를 PostgreSQL로 일괄 이관하지 않았습니다.
