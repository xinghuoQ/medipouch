export interface SpeakOptions {
  lang?: string;
  rate?: number;
  onEnd?: () => void;
}

let currentUtterance: SpeechSynthesisUtterance | null = null;

function getSynth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  if (!('speechSynthesis' in window)) return null;
  return window.speechSynthesis;
}

function pickChineseVoice(
  synth: SpeechSynthesis,
): SpeechSynthesisVoice | undefined {
  const voices = synth.getVoices();
  return (
    voices.find((voice) => voice.lang?.toLowerCase() === 'zh-cn') ??
    voices.find((voice) => voice.lang?.toLowerCase().startsWith('zh'))
  );
}

/**
 * Web Speech API 中文慢速朗读（zh-CN / rate 0.85），单例保证同一时刻只播报一段。
 */
export const speechService = {
  isSupported(): boolean {
    return (
      getSynth() !== null && typeof SpeechSynthesisUtterance !== 'undefined'
    );
  },

  speak(text: string, options: SpeakOptions = {}): void {
    const synth = getSynth();
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      options.onEnd?.();
      return;
    }
    try {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = options.lang ?? 'zh-CN';
      utterance.rate = options.rate ?? 0.85;
      const voice = pickChineseVoice(synth);
      if (voice) utterance.voice = voice;

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (currentUtterance === utterance) currentUtterance = null;
        options.onEnd?.();
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      currentUtterance = utterance;
      synth.speak(utterance);
    } catch {
      currentUtterance = null;
      options.onEnd?.();
    }
  },

  stop(): void {
    const synth = getSynth();
    currentUtterance = null;
    if (!synth) return;
    try {
      synth.cancel();
    } catch {
      /* 忽略浏览器兼容性异常 */
    }
  },
};
