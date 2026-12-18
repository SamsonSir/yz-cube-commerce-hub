import { CommerceFrame } from '../commerce-ui/frame';
import { ProductsView } from '../commerce-ui/catalog';

export default function Page() {
  return (
    <CommerceFrame active="products">
      <ProductsView />
    </CommerceFrame>
  );
}
