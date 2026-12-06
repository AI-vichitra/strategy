'use client';
import { useState } from 'react';
import { styles } from './ResearchDirection';

export interface RecommendationSection {
  key: string;
  title: string;
  description?: string;
}

export interface OutputSelection {
  section_keys: string[];
  custom_topics: string[];
  depth: 'full' | 'summary' | 'detailed';
}

interface RecommendationsSelectionProps {
  sections: RecommendationSection[];
  preselected: string[];
  // When provided (a remount after Back), the selection is restored from
  // here instead of from preselected — same pattern as ResearchDirection's
  // initialSelection.
  initialSelection?: OutputSelection | null;
  onBack: () => void;
  onComplete: (outputSelection: OutputSelection) => void;
}

export default function RecommendationsSelection({ sections, preselected, initialSelection, onBack, onComplete }: RecommendationsSelectionProps) {
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(
    () => new Set(initialSelection ? initialSelection.section_keys : preselected)
  );
  const [customTopics, setCustomTopics] = useState<string[]>(() => (initialSelection ? [...initialSelection.custom_topics] : []));
  const [addingTopic, setAddingTopic] = useState(false);
  const [topicDraft, setTopicDraft] = useState('');
  const [depth, setDepth] = useState<'full' | 'summary' | 'detailed'>(() => initialSelection?.depth ?? 'full');

  const toggleSection = (key: string) => {
    setCheckedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const commitTopicDraft = () => {
    const text = topicDraft.trim();
    if (text) setCustomTopics(prev => [...prev, text]);
    setTopicDraft('');
    setAddingTopic(false);
  };

  const removeTopic = (idx: number) => {
    setCustomTopics(prev => prev.filter((_, i) => i !== idx));
  };

  const handleContinue = () => {
    onComplete({ section_keys: Array.from(checkedKeys), custom_topics: customTopics, depth });
  };

  const canContinue = sections.length === 0 || checkedKeys.size > 0 || customTopics.length > 0;

  return (
    <div style={styles.card}>
      <h2 style={styles.header}>Recommendations</h2>
      <p style={styles.subheader}>
        Choose what this report should recommend. Unticked sections are left out; core sections are always included.
      </p>

      {sections.length === 0 && (
        <p style={styles.note}>
          No preset recommendation sections for this template — add a custom topic below, or continue (the report will include the standard sections).
        </p>
      )}

      {sections.map(section => (
        <div key={section.key} style={styles.headingBlock}>
          <div style={styles.headingRow}>
            <label style={styles.headingLabelRow}>
              <input
                type="checkbox"
                style={styles.checkbox}
                checked={checkedKeys.has(section.key)}
                onChange={() => toggleSection(section.key)}
              />
              <span style={styles.headingText}>{section.title}</span>
            </label>
          </div>
          {section.description && (
            <p style={styles.subheader}>{section.description}</p>
          )}
        </div>
      ))}

      <div style={styles.customTopicsBlock}>
        {customTopics.map((topic, idx) => (
          <div key={idx} style={styles.topicRow}>
            <span style={styles.topicText}>{topic}</span>
            <button type="button" style={styles.removeTopicBtn} onClick={() => removeTopic(idx)} aria-label="Remove topic">
              ×
            </button>
          </div>
        ))}
        {addingTopic ? (
          <input
            type="text"
            autoFocus
            style={styles.topicInput}
            placeholder="Type a custom recommendation topic…"
            value={topicDraft}
            onChange={e => setTopicDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') commitTopicDraft();
            }}
            onBlur={commitTopicDraft}
          />
        ) : (
          <button type="button" style={styles.addTopicLink} onClick={() => setAddingTopic(true)}>
            + Add a custom topic
          </button>
        )}
      </div>

      <div style={styles.customTopicsBlock}>
        <span style={styles.marketFieldLabel}>Report depth</span>
        <label style={styles.radioRow}>
          <input type="radio" checked={depth === 'full'} onChange={() => setDepth('full')} />
          Full
        </label>
        <label style={styles.radioRow}>
          <input type="radio" checked={depth === 'summary'} onChange={() => setDepth('summary')} />
          Executive summary
        </label>
        <label style={styles.radioRow}>
          <input type="radio" checked={depth === 'detailed'} onChange={() => setDepth('detailed')} />
          Detailed
        </label>
      </div>

      {!canContinue && <div style={styles.note}>Select at least one section or add a custom topic to continue.</div>}

      <div style={styles.footer}>
        <button
          type="button"
          style={{ ...styles.continueBtn, ...(canContinue ? {} : styles.continueBtnDisabled) }}
          onClick={handleContinue}
          disabled={!canContinue}
        >
          Continue
        </button>
        <button type="button" style={styles.backBtn} onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
