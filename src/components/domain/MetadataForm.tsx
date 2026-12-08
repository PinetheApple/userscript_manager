import { useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { validateMatchPattern } from '../../shared/url-matcher';
import { validateConnectEntry } from '../../shared/connect-matcher';
import type { TGrantType, TRunAt, IUserScript } from '../../shared/types';

const GRANT_OPTIONS: TGrantType[] = [
  'GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_listValues',
  'GM_xmlhttpRequest', 'GM_addStyle',
];

const RUN_AT_OPTIONS: TRunAt[] = ['document-start', 'document-end', 'document-idle'];

interface IMetadataFormProps {
  script: IUserScript;
  onChange: (updates: Partial<IUserScript>) => void;
}

const CHIP_BASE_CLASS = 'rounded text-xs border transition-colors cursor-pointer';
const CHIP_SELECTED_CLASS = 'border-accent/60 bg-accent/20 text-accent';

interface IListItemProps {
  value: string;
  index: number;
  onRemove: (index: number) => void;
}

function ListItem({ value, index, onRemove }: IListItemProps) {
  function handleRemoveClick() {
    onRemove(index);
  }

  return (
    <div className="flex items-center gap-2">
      <code className="flex-1 text-xs bg-zinc-800 text-zinc-300 px-2 py-1 rounded font-mono truncate">
        {value}
      </code>
      <Button variant="ghost" size="sm" onClick={handleRemoveClick} aria-label="Remove">
        <svg className="h-3.5 w-3.5 text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
        </svg>
      </Button>
    </div>
  );
}

interface IListFieldProps {
  label: string;
  items: string[];
  placeholder: string;
  validate: (value: string) => string | null;
  onChange: (items: string[]) => void;
}

function useListDraft({ items, validate, onChange }: Pick<IListFieldProps, 'items' | 'validate' | 'onChange'>) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  function add() {
    const value = draft.trim();
    const err = validate(value);
    if (err) {
      setError(err);
      return;
    }
    onChange([...items, value]);
    setDraft('');
    setError('');
  }

  function handleDraftChange(e: ChangeEvent<HTMLInputElement>) {
    setDraft(e.target.value);
    setError('');
  }

  function handleDraftKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') add();
  }

  return { draft, error, add, handleDraftChange, handleDraftKeyDown };
}

function ListField({ label, items, placeholder, validate, onChange }: IListFieldProps) {
  const { draft, error, add, handleDraftChange, handleDraftKeyDown } = useListDraft({ items, validate, onChange });

  function handleRemove(index: number) {
    onChange(items.filter((_, i) => i !== index));
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-zinc-300">{label}</label>
      <div className="flex flex-col gap-1">
        {items.map((item, i) => (
          <ListItem key={i} index={i} value={item} onRemove={handleRemove} />
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={handleDraftChange}
          onKeyDown={handleDraftKeyDown}
          placeholder={placeholder}
          error={error}
          className="flex-1 h-8 text-xs"
        />
        <Button variant="secondary" size="sm" onClick={add}>Add</Button>
      </div>
    </div>
  );
}

interface IOptionChipProps<T extends string> {
  value: T;
  selected: boolean;
  className: string;
  unselectedClassName: string;
  onSelect: (value: T) => void;
}

function OptionChip<T extends string>({ value, selected, className, unselectedClassName, onSelect }: IOptionChipProps<T>) {
  function handleClick() {
    onSelect(value);
  }

  return (
    <button
      onClick={handleClick}
      className={[CHIP_BASE_CLASS, className, selected ? CHIP_SELECTED_CLASS : unselectedClassName].join(' ')}
    >
      {value}
    </button>
  );
}

interface ISectionProps {
  script: IUserScript;
  onChange: (updates: Partial<IUserScript>) => void;
}

function BasicInfoFields({ script, onChange }: ISectionProps) {
  function handleNameChange(e: ChangeEvent<HTMLInputElement>) {
    onChange({ name: e.target.value });
  }

  function handleVersionChange(e: ChangeEvent<HTMLInputElement>) {
    onChange({ version: e.target.value });
  }

  function handleDescriptionChange(e: ChangeEvent<HTMLInputElement>) {
    onChange({ description: e.target.value });
  }

  function handleAuthorChange(e: ChangeEvent<HTMLInputElement>) {
    onChange({ author: e.target.value });
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Name" value={script.name} onChange={handleNameChange} placeholder="My Script" />
        <Input label="Version" value={script.version} onChange={handleVersionChange} placeholder="1.0.0" />
      </div>
      <Input label="Description" value={script.description} onChange={handleDescriptionChange} placeholder="What does this script do?" />
      <Input label="Author" value={script.author} onChange={handleAuthorChange} placeholder="Your name" />
    </>
  );
}

function RunAtField({ script, onChange }: ISectionProps) {
  function handleSelect(runAt: TRunAt) {
    onChange({ runAt });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-zinc-300">Run at</label>
      <div className="flex gap-2">
        {RUN_AT_OPTIONS.map(opt => (
          <OptionChip
            key={opt}
            value={opt}
            selected={script.runAt === opt}
            className="px-2.5 py-1 font-medium"
            unselectedClassName="border-border bg-surface-raised text-zinc-400 hover:border-zinc-600"
            onSelect={handleSelect}
          />
        ))}
      </div>
    </div>
  );
}

function GrantsField({ script, onChange }: ISectionProps) {
  function handleToggle(grant: TGrantType) {
    const has = script.grants.includes(grant);
    onChange({ grants: has ? script.grants.filter(g => g !== grant) : [...script.grants, grant] });
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-zinc-300">Grants</label>
      <div className="flex flex-wrap gap-1.5">
        {GRANT_OPTIONS.map(grant => (
          <OptionChip
            key={grant}
            value={grant}
            selected={script.grants.includes(grant)}
            className="px-2 py-0.5 font-mono"
            unselectedClassName="border-border bg-surface-raised text-zinc-500 hover:border-zinc-600 hover:text-zinc-300"
            onSelect={handleToggle}
          />
        ))}
      </div>
    </div>
  );
}

function PatternFields({ script, onChange }: ISectionProps) {
  function handleMatchPatternsChange(matchPatterns: string[]) {
    onChange({ matchPatterns });
  }

  function handleExcludePatternsChange(excludePatterns: string[]) {
    onChange({ excludePatterns });
  }

  return (
    <>
      <ListField
        label="Match patterns"
        items={script.matchPatterns}
        placeholder="https://example.com/*"
        validate={validateMatchPattern}
        onChange={handleMatchPatternsChange}
      />
      <ListField
        label="Exclude patterns"
        items={script.excludePatterns}
        placeholder="https://example.com/skip/*"
        validate={validateMatchPattern}
        onChange={handleExcludePatternsChange}
      />
    </>
  );
}

export function MetadataForm({ script, onChange }: IMetadataFormProps) {
  function handleConnectsChange(connects: string[]) {
    onChange({ connects });
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <BasicInfoFields script={script} onChange={onChange} />
      <RunAtField script={script} onChange={onChange} />
      <PatternFields script={script} onChange={onChange} />
      <GrantsField script={script} onChange={onChange} />
      <ListField
        label="Connect (GM_xmlhttpRequest hosts; empty allows any)"
        items={script.connects ?? []}
        placeholder="api.example.com"
        validate={validateConnectEntry}
        onChange={handleConnectsChange}
      />
    </div>
  );
}
