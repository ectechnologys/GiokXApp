// Settings → Coverage Map, as the web's CoverageSettings.
import { CoverageMapEditor } from './CoverageMapEditor';
import { SectionColumn, SettingCard } from './common';

export function CoverageSettings({ tenantId }: { tenantId: string }) {
  return (
    <SectionColumn max={1024}>
      <SettingCard plan="coverage_map" title="Coverage Map" subtitle="Draw your service zones on the map — name and colour each area, mark it Active or Coming Soon, and optionally show the map on your landing page">
        <CoverageMapEditor tenantId={tenantId} />
      </SettingCard>
    </SectionColumn>
  );
}
