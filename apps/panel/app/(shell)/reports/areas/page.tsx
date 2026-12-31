import { GroupCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('areas');

export default function ReportsAreasPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'areas',
    searchParams,
    children: (cards) => <GroupCards {...cards} group="areas" />,
  });
}
