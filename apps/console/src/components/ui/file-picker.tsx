'use client';
import {useRef, useState, type InputHTMLAttributes} from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'className'> & {
  /** Button text, e.g. 选择图片 / 选择文件. */
  label?: string;
  onFiles: (files: File[]) => void;
  'data-testid'?: string;
};

/** Native file inputs speak the browser's language ("Choose File"); this keeps the wording in Chinese. */
export function FilePicker({label = '选择文件', onFiles, disabled, multiple, ...input}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState<string[]>([]);
  return (
    <span className="file-picker">
      <button type="button" className="btn btn-outline" disabled={disabled} onClick={() => ref.current?.click()}>
        {label}
      </button>
      <span className="file-picker-name" title={names.join('、')}>
        {names.length ? (names.length > 1 ? names.length + ' 个文件：' : '') + names.join('、') : '未选择文件'}
      </span>
      <input
        {...input}
        ref={ref}
        type="file"
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        multiple={multiple}
        onChange={e => {
          const files = Array.from(e.target.files || []);
          setNames(files.map(f => f.name));
          onFiles(files);
          // Picking the same file again should still count as a new choice.
          e.target.value = '';
        }}
      />
    </span>
  );
}
