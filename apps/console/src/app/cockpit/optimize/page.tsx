import { CommerceFrame } from '../commerce-ui/frame';
import { OptimizeView } from '../commerce-ui/optimize';
export default function Page() {
  return (
    <CommerceFrame active="optimize">
      <OptimizeView />
    </CommerceFrame>
  );
}
