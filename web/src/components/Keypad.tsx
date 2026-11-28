import { Icon } from './Icon';
import type { Copy } from '../i18n';
import type { Stage } from '../api';

const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export function Keypad({ enabled, stage, labels, onKey }: {
  enabled: boolean; stage?: Stage; labels: Copy; onKey(key: string): void;
}) {
  const shortcuts: Record<string, string> = {
    '1': labels.nextDate, '2': labels.lastOrder, '3': labels.documents, '4': labels.attendance,
    '5': labels.summaryShort, '8': labels.legalAidShort, '9': labels.repeat, '0': labels.callback, '#': labels.hangup,
  };

  return (
    <div className="keypad" role="group" aria-label={labels.numberPad}>
      {keys.map((key) => {
        const languageChoices: Record<string, string> = { '1': 'हिंदी', '2': 'English', '3': 'ಕನ್ನಡ', '4': 'తెలుగు' };
        const hint = stage === 'language' && languageChoices[key] ? languageChoices[key] : stage === 'questions' ? shortcuts[key] : key === '#' ? labels.hangup : stage === 'pick' && key === '0' ? labels.callback : undefined;
        const backspace = key === '*' && stage === 'pin';
        return (
          <button
            className="dial-key" key={key} type="button" data-testid={`key-${key}`}
            disabled={!enabled || (key === '*' && !backspace) || (stage === 'locked' && key !== '0' && key !== '#') || (stage === 'language' && !['0', '1', '2', '3', '4', '#'].includes(key)) || (stage === 'pick' && !['0','1','2','3','4','5','6','7','8','9','#'].includes(key))}
            aria-label={backspace ? labels.clear : hint ? `${key} — ${hint}` : key}
            onClick={() => onKey(key)}
          >
            {backspace ? <Icon name="backspace" size={20} /> : <span className="dial-number">{key}</span>}
            {(stage === 'questions' || stage === 'language' || (stage === 'pick' && key === '0')) && hint && <span className="dial-hint">{hint}</span>}
          </button>
        );
      })}
    </div>
  );
}
