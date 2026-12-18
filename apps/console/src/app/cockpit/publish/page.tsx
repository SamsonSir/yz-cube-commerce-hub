import { CommerceFrame } from '../commerce-ui/frame';
import { PublishView } from '../commerce-ui/workbench';

export default function Page() {
  return (
    <CommerceFrame active="publish">
      <PublishView />
    </CommerceFrame>
  );
}
