"""Bound workbook input before opening or parsing it in an import worker."""

from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path, PurePosixPath
import zipfile

MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_EXPANDED_BYTES = 32 * 1024 * 1024
MAX_ROWS = 10000
MAX_COLUMNS = 128
MAX_ENTRIES = 256


def _size(source):
    if isinstance(source, (str, Path)):
        return Path(source).stat().st_size
    position = source.tell()
    source.seek(0, 2)
    size = source.tell()
    source.seek(position)
    return size


def check_xlsx(source):
    if _size(source) > MAX_FILE_BYTES:
        raise ValueError("Workbook exceeds the 4 MiB upload limit.")
    try:
        with zipfile.ZipFile(source) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_ENTRIES or sum(entry.file_size for entry in entries) > MAX_EXPANDED_BYTES:
                raise ValueError("XLSX exceeds its decompression budget.")
            if any(entry.flag_bits & 1 or entry.filename.startswith("/") or
                   ".." in PurePosixPath(entry.filename).parts or chr(92) in entry.filename for entry in entries):
                raise ValueError("XLSX contains unsupported ZIP entries.")
            names = archive.namelist()
            if len(set(names)) != len(names) or not {"[Content_Types].xml", "xl/workbook.xml"}.issubset(names):
                raise ValueError("ZIP file is not an XLSX workbook.")
    except zipfile.BadZipFile as error:
        raise ValueError("Invalid XLSX ZIP structure.") from error


def xlsx_rows(sheet):
    if (sheet.max_row or 0) > MAX_ROWS + 1 or (sheet.max_column or 0) > MAX_COLUMNS:
        raise ValueError("Worksheet exceeds the row or column limit.")
    sheet.reset_dimensions()
    for index, row in enumerate(sheet.iter_rows(values_only=True)):
        if index > MAX_ROWS or len(row) > MAX_COLUMNS:
            raise ValueError("Worksheet exceeds the row or column limit.")
        yield row


def cell_value(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return value


@contextmanager
def open_workbook(source, legacy=False):
    if legacy:
        if _size(source) > MAX_FILE_BYTES:
            raise ValueError("Workbook exceeds the 4 MiB upload limit.")
        from xlrd import open_workbook as open_xls, XL_CELL_DATE, XL_CELL_BOOLEAN, xldate_as_datetime
        workbook = open_xls(str(source), on_demand=True)
        try:
            def rows(name):
                sheet = workbook.sheet_by_name(name)
                if sheet.nrows > MAX_ROWS + 1 or sheet.ncols > MAX_COLUMNS:
                    raise ValueError("Worksheet exceeds the row or column limit.")
                for index in range(sheet.nrows):
                    yield tuple(xldate_as_datetime(cell.value, workbook.datemode)
                                if cell.ctype == XL_CELL_DATE else bool(cell.value) if cell.ctype == XL_CELL_BOOLEAN else cell.value for cell in sheet.row(index))
            yield workbook.sheet_names(), rows
        finally:
            workbook.release_resources()
        return

    check_xlsx(source)
    import openpyxl
    workbook = openpyxl.load_workbook(source, read_only=True, data_only=True, keep_links=False)
    try:
        yield workbook.sheetnames, lambda name: xlsx_rows(workbook[name])
    finally:
        workbook.close()
