# Backend setup

Java 17, Spring Boot 4.1.1, PostgreSQL, Gradle을 사용합니다. DataGrip은 DB 접속 도구이며 서버는 별도로 실행돼 있어야 합니다.

## 새 환경 구성

1. PostgreSQL에서 `moaon_user` 로그인 역할과 `moaon` 데이터베이스를 만듭니다. 비밀번호는 명령줄에 적지 말고 프롬프트에서 설정합니다.
2. `moaon_user`가 소유한 빈 DB에 [schema.sql](database/postgresql/schema.sql)을 적용합니다. 이 파일은 스키마만 포함하며 데이터는 포함하지 않습니다.
3. `.env.example`을 `.env`로 복사하고 `DB_PASSWORD`와 `JWT_SECRET`을 채웁니다. `JWT_SECRET`은 무작위 32바이트 이상의 Base64 값이어야 합니다. `.env`는 Git에 추가하지 않습니다.

```powershell
createuser -U postgres --pwprompt moaon_user
createdb -U postgres -O moaon_user moaon
psql -h localhost -U moaon_user -d moaon -v ON_ERROR_STOP=1 -f database/postgresql/schema.sql
Copy-Item .env.example .env
.\gradlew.bat bootRun
```

JWT 서명 키는 로컬 PowerShell에서 `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`로 생성하고 `.env`의 `JWT_SECRET`에 입력합니다. 비밀번호나 키를 코드와 Git에 넣지 않습니다.

기존 PostgreSQL DB에는 [관리자 계정 변경 SQL](database/postgresql/20261208_create_admin_account.sql)을 한 번 적용합니다. 새 DB도 기본 `schema.sql` 다음에 이 변경 SQL을 적용합니다. 이후 `./Initialize-Admin.ps1`을 실행해 이메일과 초기 비밀번호를 입력합니다. 초기화 명령은 관리자 계정이 이미 있으면 중단하며, 비밀번호를 인자로 받지 않습니다.

```powershell
psql -h localhost -U moaon_user -d moaon -v ON_ERROR_STOP=1 -f database/postgresql/20261208_create_admin_account.sql
.\Initialize-Admin.ps1
```

관리자 페이지는 `/admin`, 일반 회원은 기존 로그인 화면을 사용합니다. 관리자는 별도 계정이며 일반 회원 토큰으로 관리자 API에 접근할 수 없습니다. 관리자 토큰은 프런트 메모리에만 보관되어 새로고침 시 다시 로그인합니다.

기존 `moaon` DB에는 `schema.sql`을 다시 적용하지 않습니다. `database/postgresql/`의 날짜별 SQL은 기존 설치를 위한 변경 기록이며 자동 적용되지 않습니다.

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
- 계약 파일 본문은 로컬 업로드 경로에, 신규 업로드 메타데이터는 `document_reviews`에 저장합니다.
- 기존 JSON 데이터를 PostgreSQL로 일괄 이관하지 않았습니다.
