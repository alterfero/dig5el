# Extracted verbatim from DIG4EL v1; see ../LICENSE.txt and manifest.json.
import pandas as pd

def normalize_column(column):
    col_sum = column.sum()
    if col_sum == 0:
        # All values are 0, assign a uniform distribution
        return pd.Series([1 / len(column)] * len(column), index=column.index)
    else:
        # Normalize the column
        return column / col_sum
