# Extracted verbatim from DIG4EL v1; see ../LICENSE.txt and manifest.json.
import re
from collections import defaultdict
DEFAULT_DELIMITERS = [".", ",", ":", ";", "?", "!", "(", ")", " "]

def custom_split(text, delimiters=DEFAULT_DELIMITERS):
    # print("XXXXXXXXXXXX splitting {} with {}".format(text, delimiters))
    punctuation = [".", ",", ":", ";", "?", "!", "(", ")"]
    # Create a regular expression pattern using the provided delimiters
    pattern = '|'.join(map(re.escape, delimiters))
    # Use re.split() to split the text based on the pattern
    split_text = re.split(pattern, text)
    # remove punctuation attached to words
    split_text = [word.strip(''.join(punctuation)) for word in split_text]
    # remove extra spaces
    split_text = [word for word in split_text if word]
    # remove spaces around each word
    split_text = [word.strip() for word in split_text]
    # remove CAPS
    split_text = [word.lower() for word in split_text]
    # deal with homographs
    word_counts = defaultdict(int)
    # Create a new list with unique identifiers
    unique_words = []
    for word in split_text:
        word_counts[word] += 1
        if word_counts[word] > 1:
            unique_words.append(f"{word}_{word_counts[word]}")
        else:
            unique_words.append(word)
    return unique_words
