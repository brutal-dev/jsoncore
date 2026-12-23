// JSONCore improved (sandbox) — write policy normalization.
// Improvement #4 (inspiração: patchloom write_policy). Aplica transformações de texto
// sobre o resultado cirúrgico ANTES da escrita. O undo continua restaurando o texto
// original verbatim (pré-policy) — política não é parte do estado de undo.

export class WritePolicyError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'WritePolicyError';
    this.details = details;
  }
}

// policy: { normalize_eol?: 'crlf'|'lf', trim_trailing_whitespace?: boolean, ensure_final_newline?: boolean }
// Ordem determinística: EOL primeiro (linhas uniformes), depois trim (regex tolera \r
// residual de CRLF), por último o newline final (segue a EOL normalizada).
// Retorna { text, applied: string[]|null }.
export function applyWritePolicy(text, policy) {
  if (!policy || typeof policy !== 'object') return { text, applied: null };
  const applied = [];
  let t = text;
  if (policy.normalize_eol === 'crlf') {
    t = t.replace(/\r?\n/g, '\r\n');
    applied.push('normalize_eol=crlf');
  } else if (policy.normalize_eol === 'lf') {
    t = t.replace(/\r\n/g, '\n');
    applied.push('normalize_eol=lf');
  } else if (policy.normalize_eol !== undefined && policy.normalize_eol !== null) {
    throw new WritePolicyError(`normalize_eol must be "crlf" or "lf" (got ${JSON.stringify(policy.normalize_eol)})`);
  }
  if (policy.trim_trailing_whitespace === true) {
    // (?=\r?$): linhas CRLF retêm \r após o split('\n') — o trim precisa olhar através dele.
    t = t.split('\n').map((l) => l.replace(/[ \t]+(?=\r?$)/, '')).join('\n');
    applied.push('trim_trailing_whitespace');
  } else if (policy.trim_trailing_whitespace !== undefined && policy.trim_trailing_whitespace !== false) {
    throw new WritePolicyError('trim_trailing_whitespace must be a boolean');
  }
  if (policy.ensure_final_newline === true) {
    // O newline final segue a EOL normalizada (evita EOL misto quando normalize_eol=crlf).
    const eol = policy.normalize_eol === 'crlf' ? '\r\n' : '\n';
    if (!t.endsWith('\n')) { t += eol; applied.push('ensure_final_newline'); }
  } else if (policy.ensure_final_newline !== undefined && policy.ensure_final_newline !== false) {
    throw new WritePolicyError('ensure_final_newline must be a boolean');
  }
  return { text: t, applied: applied.length ? applied : null };
}
