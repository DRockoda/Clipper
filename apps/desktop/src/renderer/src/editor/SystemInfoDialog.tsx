import { Button } from '@clipper/ui';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SystemInfo } from '../../../shared/ipc';
import { useT } from '../state/i18n';
import { Modal } from './common';
import { Group, Row } from './settings-ui';

const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(bytes < 10 * 1024 ** 3 ? 1 : 0)} GB`;

function uptimeText(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** Help → System info: the PC the app is running on, to read out or copy into a message when something needs help. */
export function SystemInfoDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void window.clipper.app.systemInfo().then(setInfo);
  }, []);

  const lines = (i: SystemInfo): Array<[string, string]> => [
    ['Windows', `${i.os} (${i.osBuild}, ${i.arch})`],
    ['Processor', `${i.cpu.model} · ${i.cpu.cores} threads${i.cpu.speedMhz ? ` · ${(i.cpu.speedMhz / 1000).toFixed(1)} GHz` : ''}`],
    ['Memory', `${gb(i.memory.total)} total, ${gb(i.memory.free)} free`],
    ...i.gpus.map((g, n): [string, string] => [n === 0 ? 'Graphics' : '', `${g.description}${g.active ? ' (in use)' : ''}`]),
    ...i.displays.map((d, n): [string, string] => [
      n === 0 ? 'Screens' : '',
      `${d.width} × ${d.height} at ${Math.round(d.scale * 100)}%${d.refreshRate ? `, ${d.refreshRate} Hz` : ''}`,
    ]),
    ['Free disk space', i.diskFree === null ? 'Unknown' : gb(i.diskFree)],
    ['Up for', uptimeText(i.uptime)],
  ];

  const copy = async (): Promise<void> => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(
        lines(info)
          .map(([k, v]) => `${k ? `${k}: ` : '    '}${v}`)
          .join('\n'),
      );
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      title={t('System info')}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button icon={copied ? <Check size={13} /> : <Copy size={13} />} onClick={() => void copy()} disabled={!info}>
            {copied ? t('Copied') : t('Copy')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('Close')}
          </Button>
        </>
      }
    >
      <div data-system-info>
        {!info ? (
          <p className="py-6 text-center text-xs text-subtle">{t('Reading this PC…')}</p>
        ) : (
          <>
            <p className="mb-3 text-[11px] leading-relaxed text-subtle">
              {t('What this PC is made of. Nothing here names you, your files or your folders.')}
            </p>
            <Group title={t('This PC')}>
              {lines(info).map(([label, value], i) => (
                <Row key={i} label={t(label)} hint={undefined}>
                  <span className="max-w-72 text-right text-xs break-words text-text">{value}</span>
                </Row>
              ))}
            </Group>
          </>
        )}
      </div>
    </Modal>
  );
}
