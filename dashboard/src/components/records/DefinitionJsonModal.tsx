import { useState } from 'react';

import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import JsonEditor from '@/components/JsonEditor';
import Modal from '@/components/Modal';
import { definitionProblem } from '@/utils/recordFields';
import type { RecordSetDefinition } from '@/types/record';

// For what the editor doesn't offer. Applied only on Apply and only in a shape
// the editor can show, so half-typed edits never reach it.
export default function DefinitionJsonModal({
  definition,
  onApply,
  onClose
}: {
  definition: RecordSetDefinition;
  onApply: (definition: RecordSetDefinition) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState<unknown>(definition);
  const [parses, setParses] = useState(true);
  const problem = parses ? definitionProblem(value) : null;
  return (
    <Modal
      open
      size="lg"
      title="Edit as JSON"
      description="Each column names where its value comes from: a built-in value, a metadata key, a JSON value in a step, or a table cell. Checked again when it's previewed and saved."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!parses || problem !== null}
            onClick={() => {
              onApply(value as RecordSetDefinition);
              onClose();
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <JsonEditor
          id="record-set-definition"
          label="Traces, rows, columns and how long they're kept"
          rows={22}
          value={value}
          onValidChange={setParses}
          onChange={setValue}
        />
        {problem && <ErrorMessage message={problem} />}
      </div>
    </Modal>
  );
}
