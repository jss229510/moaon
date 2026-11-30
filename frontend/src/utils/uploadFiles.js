// 서류 업로드(서류 검토 · 이사 여정 계약·보증 확인)에서 받는 파일 형식과 안내 문구
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const UPLOAD_ACCEPT = ".png,.jpg,.jpeg,.pdf,.docx,.hwp";
export const UPLOAD_TYPES_LABEL = "PNG, JPG, PDF, DOCX, HWP";
export const UPLOAD_NOTICE = `${UPLOAD_TYPES_LABEL} 파일만 올릴 수 있어요. 그 밖의 형식은 올릴 수 없어요.`;

const kinds = { png: "image", jpg: "image", jpeg: "image", pdf: "pdf", docx: "document", hwp: "document" };

export function fileExtension(name) {
  return /\.([^.]+)$/.exec(name ?? "")?.[1].toLowerCase() ?? "";
}

/** "image" | "pdf" | "document"(브라우저 미리보기 불가) | null(허용하지 않는 형식) */
export function uploadKind(name) {
  return kinds[fileExtension(name)] ?? null;
}

/** 선택한 파일을 허용·형식 불가·용량 초과로 나눈다. */
export function splitUploads(files) {
  const accepted = [];
  let wrongType = 0;
  let wrongSize = 0;
  for (const file of files) {
    if (!uploadKind(file.name)) wrongType += 1;
    else if (file.size <= 0 || file.size > UPLOAD_MAX_BYTES) wrongSize += 1;
    else accepted.push(file);
  }
  return { accepted, wrongType, wrongSize };
}

// 파일 이름으로 서류 종류를 짐작한다. 모르면 null (체크리스트는 사용자가 직접 체크)
const documentPatterns = [
  ["임대차계약서", /계약서|임대차|lease|contract/i],
  ["주민등록등본", /등본|주민등록표/],
  ["신분 확인 서류", /신분증|주민등록증|운전면허|여권|passport|\bid\b/i],
  ["소득 증빙 서류", /소득|원천징수|급여|income/i],
  ["통장 사본", /통장|계좌|bank/i],
];
export function guessDocument(fileName, documentNames) {
  return documentPatterns.find(([name, pattern]) => documentNames.includes(name) && pattern.test(fileName))?.[0] ?? null;
}

/** 제외된 파일이 있을 때 보여 줄 문구 */
export function rejectionMessage({ wrongType, wrongSize }) {
  return [
    wrongType ? `${wrongType}개는 올릴 수 없는 형식이라 제외했어요 · ${UPLOAD_TYPES_LABEL}만 올릴 수 있어요.` : "",
    wrongSize ? `${wrongSize}개는 비어 있거나 20MB를 넘어 제외했어요.` : "",
  ].filter(Boolean).join(" ");
}
