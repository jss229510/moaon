import React from "react";
import { VscFilePdf } from "react-icons/vsc";
import { PiMicrosoftWordLogoFill } from "react-icons/pi";
import { FaFileImage, FaRegFileAlt } from "react-icons/fa";
import { fileExtension } from "../utils/uploadFiles";

export default function DocumentFileIcon({ name = "" }) {
  const extension = fileExtension(name);
  const type = extension === "pdf" ? "pdf" : ["doc", "docx"].includes(extension) ? "word" : ["png", "jpg", "jpeg"].includes(extension) ? "image" : "file";
  const Icon = { pdf: VscFilePdf, word: PiMicrosoftWordLogoFill, image: FaFileImage, file: FaRegFileAlt }[type];
  return <span className={`doc-file-type-icon doc-file-type-${type}`} role="img" aria-label={{ pdf: "PDF 파일", word: "Word 문서", image: "이미지 파일", file: "문서 파일" }[type]}><Icon aria-hidden="true" focusable="false" /></span>;
}
