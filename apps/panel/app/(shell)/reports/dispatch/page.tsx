import { ForecastAccuracyCard } from '../../../../src/forecast/accuracy-card.tsx';
import { DispatchCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('dispatch');

export default function ReportsDispatchPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'dispatch',
    searchParams,
    // Handoff 100: the demand forecast's accuracy beside the dispatch figures.
    children: (cards) => (
      <>
        <DispatchCards {...cards} />
        <ForecastAccuracyCard keys={new Set(cards.session.permissionKeys)} />
      </>
    ),
  });
}
