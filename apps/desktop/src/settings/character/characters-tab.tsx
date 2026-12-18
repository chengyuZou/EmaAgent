import { useState, type JSX } from 'react';
import { CharacterGridPage } from './character-grid-page.js';
import { CharacterDetailPage } from './character-detail-page.js';

export function CharactersTab(): JSX.Element {
  const [selectedName, setSelectedName] = useState<string | null>(null);
  if (selectedName) {
    return (
      <CharacterDetailPage
        name={selectedName}
        onBack={() => setSelectedName(null)}
      />
    );
  }
  return <CharacterGridPage onOpen={setSelectedName} />;
}
