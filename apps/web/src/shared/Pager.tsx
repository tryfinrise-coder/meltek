import { HiChevronDoubleLeft, HiChevronDoubleRight, HiChevronLeft, HiChevronRight } from 'react-icons/hi';

/** Page numbers to show: the first, the last, and two either side of the current one; null marks a gap. */
function pageList(current: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let page = 0; page < pages; page++) {
    if (page === 0 || page === pages - 1 || Math.abs(page - current) <= 1) out.push(page);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/** Page buttons and rows per page, for a list's footer (`master-foot`). Pages count from 0. */
export function Pager({ current, pages, size, onPage, onSize }: { current: number; pages: number; size: number; onPage: (page: number) => void; onSize: (size: number) => void }) {
  return (
    <>
      <nav className="m-pager" aria-label="Pages">
        <button type="button" className="m-page arrow" aria-label="First page" disabled={current === 0} onClick={() => onPage(0)}><HiChevronDoubleLeft aria-hidden="true" /></button>
        <button type="button" className="m-page arrow" aria-label="Previous page" disabled={current === 0} onClick={() => onPage(current - 1)}><HiChevronLeft aria-hidden="true" /></button>
        {pageList(current, pages).map((item, index) => item === null
          ? <span key={`gap${index}`} className="m-page-gap" aria-hidden="true">…</span>
          : <button key={item} type="button" className="m-page num" aria-current={item === current ? 'page' : undefined} onClick={() => onPage(item)}>{item + 1}</button>)}
        <button type="button" className="m-page arrow" aria-label="Next page" disabled={current >= pages - 1} onClick={() => onPage(current + 1)}><HiChevronRight aria-hidden="true" /></button>
        <button type="button" className="m-page arrow" aria-label="Last page" disabled={current >= pages - 1} onClick={() => onPage(pages - 1)}><HiChevronDoubleRight aria-hidden="true" /></button>
      </nav>
      <span className="m-rows" role="group" aria-label="Rows per page">
        <span>Rows</span>
        {[25, 50, 100].map(option => (
          <button key={option} type="button" className="num" aria-pressed={size === option} onClick={() => onSize(option)}>{option}</button>
        ))}
      </span>
    </>
  );
}
