const SENSITIVE_FILES = /(\.env(\.|$)|\.pem$|\.key$|id_rsa)/i;
const SECRET_PATTERNS = [
  { name: 'PRIVATE KEY', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: 'PRIVATE KEY HEADER', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'OpenAI/Anthropic Key', re: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  { name: 'Google API Key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { name: 'GitHub Token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'AWS Access Key', re: /\bAKIA[0-9A-Z]{16}\b/g },
];

export function scanContent(filename = '', text = '') {
  const reasons = [];
  if (filename && SENSITIVE_FILES.test(filename)) {
    reasons.push(`敏感文件名: ${filename}`);
  }
  let sanitizedText = String(text || '');
  for (const p of SECRET_PATTERNS) {
    p.re.lastIndex = 0;
    const replaced = sanitizedText.replace(p.re, '[REDACTED]');
    if (replaced !== sanitizedText) {
      reasons.push(`检测到 ${p.name}`);
      sanitizedText = replaced;
    }
  }
  return {
    blocked: reasons.length > 0,
    reasons,
    sanitizedText,
  };
}
