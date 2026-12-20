import React from 'react';
import { Pagination, PaginationProps } from './Pagination';

export type TableFooterProps = PaginationProps;

export const TableFooter: React.FC<TableFooterProps> = (props) => {
  return <Pagination {...props} />;
};

export default TableFooter;
