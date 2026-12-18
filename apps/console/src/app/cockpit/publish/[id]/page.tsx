import { CommerceFrame } from '../../commerce-ui/frame';
import { EditorView } from '../../commerce-ui/editor';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <CommerceFrame active="publish">
      <EditorView id={id} />
    </CommerceFrame>
  );
}
