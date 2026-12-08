import type { GrammarOptions, GrammarOutput, GrammarRun } from "../../lib/grammar/model";
import { storageZip } from "../admin/storage-zip";

const xml = (text: string) => Array.from(text).filter((character) => {
  const point = character.codePointAt(0)!;
  return point === 9 || point === 10 || point === 13 || (point >= 32 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || point >= 0x10000;
}).join("").replace(/[<>&"']/gu, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[character]!);
const paragraph = (text: string, style = "Normal") => text.split(/\r?\n/u).map((line) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${xml(line)}</w:t></w:r></w:p>`).join("");
const labels: Record<GrammarOptions["readerLanguage"], { conclusion: string; examples: string; sources: string; cqs: string; documents: string; pairs: string; notice: string }> = {
  English: { conclusion: "Conclusion", examples: "More examples", sources: "Sources", cqs: "Conversational questionnaires", documents: "Reference documents", pairs: "Sentence pairs", notice: "Generated draft — review the language and examples before teaching." },
  French: { conclusion: "En conclusion", examples: "Plus d’exemples", sources: "Sources", cqs: "Questionnaires conversationnels", documents: "Documents de référence", pairs: "Paires de phrases", notice: "Brouillon généré — vérifiez la langue et les exemples avant de l’utiliser en classe." },
  Bislama: { conclusion: "Long fin", examples: "Mo eksampol", sources: "Ol sos", cqs: "Ol kwestenea blong storian", documents: "Ol dokumen", pairs: "Ol pea blong sentens", notice: "Hemia wan draft — jekem lanwis mo ol eksampol bifo yu tijim." },
  Chinese: { conclusion: "总结", examples: "更多例句", sources: "资料来源", cqs: "会话问卷", documents: "参考文献", pairs: "句子对", notice: "生成草稿——用于教学前，请核查语言和例句。" },
  German: { conclusion: "Fazit", examples: "Weitere Beispiele", sources: "Quellen", cqs: "Gesprächsfragebögen", documents: "Referenzdokumente", pairs: "Satzpaare", notice: "Generierter Entwurf — Sprache und Beispiele vor dem Unterricht prüfen." },
  Indonesian: { conclusion: "Kesimpulan", examples: "Contoh tambahan", sources: "Sumber", cqs: "Kuesioner percakapan", documents: "Dokumen referensi", pairs: "Pasangan kalimat", notice: "Draf yang dihasilkan — periksa bahasa dan contoh sebelum mengajar." },
  Japanese: { conclusion: "結論", examples: "さらに例", sources: "出典", cqs: "会話アンケート", documents: "参考資料", pairs: "対訳文", notice: "生成された下書きです。授業で使用する前に言語と例文を確認してください。" },
  Russian: { conclusion: "Заключение", examples: "Дополнительные примеры", sources: "Источники", cqs: "Разговорные опросники", documents: "Справочные документы", pairs: "Пары предложений", notice: "Сгенерированный черновик — проверьте язык и примеры перед использованием в обучении." },
  Spanish: { conclusion: "Conclusión", examples: "Más ejemplos", sources: "Fuentes", cqs: "Cuestionarios conversacionales", documents: "Documentos de referencia", pairs: "Pares de oraciones", notice: "Borrador generado: revise el idioma y los ejemplos antes de usarlo en clase." },
  Swedish: { conclusion: "Sammanfattning", examples: "Fler exempel", sources: "Källor", cqs: "Samtalsfrågeformulär", documents: "Referensdokument", pairs: "Meningspar", notice: "Genererat utkast — granska språket och exemplen före undervisning." },
  Tahitian: { conclusion: "’Ōpanira’a", examples: "Te tahi atu mau hi’ora’a", sources: "Mau puna", cqs: "Mau uira’a ’āparaura’a", documents: "Mau parau fa’ahorora’a", pairs: "Mau ’ahere pereota", notice: "E pāpa’ira’a mātāmua teie — ’a hi’opo’a i te reo e te mau hi’ora’a hou te ha’api’ira’a." },
};

/** A standard editable Word document, with no external relationships or macros. */
export function lessonDocx(output: GrammarOutput, language: string, readerLanguage: GrammarOptions["readerLanguage"] = "English"): Buffer {
  const c = labels[readerLanguage];
  const body = [paragraph(output.title, "Title"), paragraph(`${language} · ${output.date}`, "Subtitle"),
    paragraph(c.notice, "Notice"), paragraph(output.introduction)];
  for (const section of output.sections) {
    body.push(paragraph(section.focus, "Heading1"), paragraph(typeof section.description === "string" ? section.description : section.description.description));
    const examples = section.examples ?? (Array.isArray(section.example) ? section.example : section.example ? [section.example] : []);
    for (const example of examples) body.push(paragraph(example.target_sentence, "Example"), paragraph(example.source_sentence, "Translation"), paragraph(example.description));
  }
  if (output.conclusion) body.push(paragraph(c.conclusion, "Heading1"), paragraph(output.conclusion));
  if (output.translation_drills?.length) {
    body.push(paragraph(c.examples, "Heading1"));
    output.translation_drills.forEach((drill, index) => body.push(paragraph(`${index + 1}. ${drill.target}`, "Example"), paragraph(drill.source, "Translation")));
  }
  body.push(paragraph(c.sources, "Heading1"));
  for (const [key, title] of [["cqs", c.cqs], ["documents", c.documents], ["pairs", c.pairs]] as const) {
    if (output.sources[key]?.length) body.push(paragraph(title, "Heading2"), ...output.sources[key]!.map((source) => paragraph(source)));
  }
  body.push(paragraph(`DIG4EL ${output.version}`, "Subtitle"));
  const files = {
    "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
      <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="245D4B"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/><w:color w:val="65736D"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="300" w:after="140"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="245D4B"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Example"><w:name w:val="Example"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="140" w:after="40"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Translation"><w:name w:val="Translation"/><w:basedOn w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Notice"><w:name w:val="Notice"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:fill="F3F3EB"/><w:spacing w:after="240"/></w:pPr><w:rPr><w:i/><w:color w:val="5A5B44"/></w:rPr></w:style></w:styles>`,
  };
  return storageZip(Object.entries(files).map(([path, content]) => ({ path, content: Buffer.from(content) })));
}

export function grammarFilename(run: GrammarRun, language: string, format: "json" | "docx"): string {
  const safe = (value: string) => value.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/gu, "_").slice(0, 65) || "grammar";
  return `dig4el_${run.options.format}_${safe(language)}_${safe(run.options.topic)}_${run.id.slice(0, 8)}.${format}`;
}
