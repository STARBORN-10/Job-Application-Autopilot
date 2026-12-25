"""
How much experience does a job really ask for? Read from the words of the posting, without AI.

read(title, description) looks at every "N years" in the text and keeps only the ones that are a requirement:
- "3+ years of experience", "0-2 yrs", "minimum two years", "experience: 5 years" count;
- "20 years in business", "a 2 year bond", "18 years of age" and "5+ years is a plus" do not;
- when several count ("4+ years in software, 1+ years with Docker") the largest minimum is the real bar;
- "freshers can apply" means 0, "not for freshers" does not.

A wrong "fresher" label sends a student to a job they cannot get, so when the text is unclear the answer is
None ("not stated"), never a guess.
"""
import re
from dataclasses import dataclass
from typing import Optional

_WORDS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
          "nine": 9, "ten": 10, "twelve": 12, "fifteen": 15}
_NUM = r"(?:\d{1,2}(?:\.\d+)?|" + "|".join(_WORDS) + r")"
_PAREN = r"(?:\s*\(\s*\d{1,2}\s*\))?"          # "two (2) years"
_YEARS = re.compile(
    rf"(?<![\d.])(?P<a>{_NUM}){_PAREN}\s*(?P<plus>\+|plus\b)?\s*(?:(?:-|–|—|to|~)\s*(?P<b>{_NUM}){_PAREN}\s*\+?\s*)?"
    r"(?:years?|yrs?\b|yoe\b)", re.IGNORECASE)
_MONTHS = re.compile(r"(?<![\d.])(?P<a>\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?months?['’]?\s+(?:of\s+)?(?:[\w-]+\s+){0,2}experience",
                     re.IGNORECASE)

# Around a number of years: signs that it is a requirement...
_EXPERIENCE = re.compile(r"\bexperience|\bexp\b|\byoe\b|\bhands[- ]on\b|\bbackground in\b|\bworking (?:with|in|on|as|knowledge)\b", re.I)
_ASKS = re.compile(r"\b(?:min(?:imum)?|at ?least|require[ds]?|requirement|must have|need(?:ed|s)?|seeking|looking for|with)\b[^.\n]{0,25}$", re.I)
# ...and signs that it is about something else.
_NOT_A_REQUIREMENT = re.compile(
    r"^\W*(?:old|of age|in business|of (?:innovation|excellence|history|heritage|legacy|service|growth|trust|operation)|"
    r"ago|bond|warranty|contract|degree|program|programme|course|agreement|service agreement|in a row|now|and counting|"
    r"full[- ]time (?:degree|course|b))", re.I)
_COMPANY_TALK = re.compile(r"(?:\b(?:for|over|past|last|nearly|almost|than|since|every|next|first|within|in the)\s+(?:the\s+)?(?:last\s+|past\s+)?$)", re.I)
_COMPANY_WORDS = re.compile(r"\b(?:founded|established|legacy|our (?:company|team|founders?)|we have been|been in|industry leader|market|bond|"
                            r"age(?:d)?|graduated|passed out|pass[- ]?out)\b", re.I)
_ABOUT_COMPANY = re.compile(r"\b(?:we|our|us|company|firm|organi[sz]ation|team|leaders?|group|agency|startup)\b[^.\n]*$", re.I)
_OPTIONAL = re.compile(r"\b(?:preferred|nice[- ]to[- ]have|(?:is |are |a |big |huge )plus\b|bonus|good to have|desirable|advantage|ideally)", re.I)

_FRESHER_NO = re.compile(
    r"\b(?:not (?:for|open to|suitable for|accepting|hiring|considering)|no|except|excluding)\s+(?:any\s+)?freshers?\b"
    r"|\bfreshers?\b[^.\n]{0,30}\b(?:excuse|not eligible|need not|do not apply|don'?t apply|please avoid|cannot apply|not allowed)", re.I)
_FRESHER_YES = re.compile(
    r"\bfreshers?\b|\bfresh (?:graduates?|grads?|engineers?)\b|\brecent (?:graduates?|grads?)\b|\bno (?:prior |previous |work )?experience (?:is )?(?:required|needed|necessary)\b"
    r"|\bentry[- ]level\b|\b(?:2025|2026|2027)\s+(?:batch|pass[- ]?outs?|graduates?)\b|\bcampus hir", re.I)
_FRESHER_TITLE = re.compile(r"\b(?:fresher|freshers|intern|internship|trainee|apprentice|graduate|entry[- ]level|new grad|campus)\b", re.I)
_EXPERIENCED = re.compile(r"\bexperienced (?:professionals?|candidates?|only|hire)\b|\bexperienced$", re.I)


@dataclass(frozen=True)
class Requirement:
    min_years: Optional[float]      # None = the posting does not say
    max_years: Optional[float] = None
    phrase: Optional[str] = None    # the words it was read from
    fresher: bool = False           # the posting says freshers may apply

    @property
    def label(self) -> Optional[str]:
        """Short text for the job's experience field: 'Fresher', '2-4 years', '5+ years' or None."""
        if self.min_years is None:
            return None
        if self.fresher and self.min_years == 0 and not self.max_years:
            return "Fresher"
        if self.max_years is not None and self.max_years > self.min_years:
            return f"{self.min_years:g}-{self.max_years:g} years"
        if self.min_years == 0:
            return "Fresher"
        if self.min_years < 1:
            return f"{round(self.min_years * 12)} months"
        return f"{self.min_years:g}+ years"


def _number(text: Optional[str]) -> Optional[float]:
    if not text:
        return None
    t = text.lower()
    return float(_WORDS[t]) if t in _WORDS else float(t)


def _requirements(text: str) -> list[tuple[float, Optional[float], str, bool]]:
    """Every (min, max, phrase, optional) in the text that asks for experience."""
    found = []
    for m in _YEARS.finditer(text):
        low, high = _number(m.group("a")), _number(m.group("b"))
        if low is None or low > 25:
            continue
        line_start = text.rfind("\n", 0, m.start()) + 1
        line_end = text.find("\n", m.end())
        line_end = len(text) if line_end == -1 else line_end
        before = text[max(line_start, m.start() - 70): m.start()]
        after = text[m.end(): min(line_end, m.end() + 80)]
        if _NOT_A_REQUIREMENT.match(after):
            continue
        near = _EXPERIENCE.search(after) or _EXPERIENCE.search(before) or _ASKS.search(before)
        is_range = high is not None or m.group("plus")
        if not near and not is_range:
            continue
        if not _EXPERIENCE.search(after[:45]) and (_COMPANY_TALK.search(before) or _COMPANY_WORDS.search(before + after[:40])):
            continue
        if (low >= 8 or _COMPANY_WORDS.search(before)) and _ABOUT_COMPANY.search(before):
            continue
        sentence = re.split(r"[.;\n]", after)[0]
        optional = bool(_OPTIONAL.search(sentence) or re.search(r"(?:preferred|nice to have|good to have|bonus)\s*:?\s*[^.\n]{0,30}$", before, re.I))
        if high is not None and high < low:
            high = None
        found.append((low, high, " ".join(m.group(0).split()), optional))
    for m in _MONTHS.finditer(text):
        found.append((int(m.group("a")) / 12.0, None, " ".join(m.group(0).split()), False))
    return found


def read(title: Optional[str], description: Optional[str] = None) -> Requirement:
    title, description = title or "", description or ""
    says_no = bool(_FRESHER_NO.search(title) or _FRESHER_NO.search(description))
    in_title = _requirements(title)
    if in_title:                                     # "Python Developer (2-4 yrs)": the title wins
        low, high, phrase, _ = max(in_title, key=lambda r: r[0])
        return Requirement(low, high, phrase, fresher=low == 0 and not says_no)

    asked = [r for r in _requirements(description) if not r[3]]
    title_fresher = bool(_FRESHER_TITLE.search(title)) and not says_no
    zero = next((r for r in asked if r[0] == 0), None)
    if zero and not says_no:                         # "0-2 years": freshers fit, whatever else is listed
        return Requirement(0.0, zero[1], zero[2], fresher=True)
    if asked:
        low, high, phrase, _ = max(asked, key=lambda r: r[0])
        if low <= 1 and (title_fresher or (_FRESHER_YES.search(description) and not says_no)):
            return Requirement(0.0, high or low or None, phrase, fresher=True)   # "freshers or up to 1 year"
        if title_fresher and low < 2:
            return Requirement(0.0, None, title, fresher=True)
        return Requirement(low, high, phrase)
    if title_fresher:
        return Requirement(0.0, None, "title", fresher=True)
    yes = _FRESHER_YES.search(description)
    if yes and not says_no:
        return Requirement(0.0, None, yes.group(0), fresher=True)
    return Requirement(None)


def is_experienced_only(label: Optional[str]) -> bool:
    """True for a source's own label such as 'Experienced professionals' (no number given)."""
    return bool(label and _EXPERIENCED.search(label.strip()))
