import { CommerceFrame } from '../commerce-ui/frame';
import { SettingsView } from '../commerce-ui/settings';

export default function Page() {
  return (
    <CommerceFrame active="store-config">
      <SettingsView />
    </CommerceFrame>
  );
}
