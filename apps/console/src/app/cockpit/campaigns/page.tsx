import { CommerceFrame } from '../commerce-ui/frame';
import { CampaignsView } from '../commerce-ui/campaigns';

export default function Page() {
  return <CommerceFrame active="campaigns"><CampaignsView /></CommerceFrame>;
}
