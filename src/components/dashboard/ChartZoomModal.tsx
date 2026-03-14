import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import ChartRenderer, { type ChartData } from "./ChartRenderer";

interface ChartZoomModalProps {
  chart: ChartData;
  open: boolean;
  onClose: () => void;
}

const ChartZoomModal = ({ chart, open, onClose }: ChartZoomModalProps) => {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-5xl w-[95vw] p-8">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-card-foreground">
            {chart.title}
          </DialogTitle>
          {chart.description && (
            <DialogDescription>{chart.description}</DialogDescription>
          )}
        </DialogHeader>
        <div className="mt-4">
          <ChartRenderer chart={chart} height={480} />
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ChartZoomModal;
