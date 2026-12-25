"""
Offline tests for "only jobs that suit me": how experience is read from a posting, India-only locations, fresher
rules, saved jobs that no longer fit, and the Shine, SmartRecruiters and Himalayas sources. All HTTP is mocked.
"""
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, use_temp_database

use_temp_database()

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

import db_migrations
import models
import schemas
from database import engine
from main import app
from services import experience, fit, geo
from services.sources import registry
from services.sources.base import FetchContext, SourceQuery
from services.sources.himalayas import HimalayasSource
from services.sources.shine import ShineSource, listing_urls, parse_listing
from services.sources.smartrecruiters import COMPANIES, SmartRecruitersSource

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)
FRESHER = schemas.GeneralSettings(max_years_experience=0, preferred_locations="Remote, India, Hybrid")

EXPERIENCE = [   # title, description, expected minimum years (None = not stated)
    ("ML Engineer", "We need 3+ years of experience in Python. 1+ years with Docker.", 3),
    ("ML Engineer", "Company with over 20 years of experience in the market. Freshers can apply.", 0),
    ("AI Engineer", "Trusted for 25 years in business. Minimum two (2) years building ML systems.", 2),
    ("AI Engineer", "Not for freshers. Good Python.", None),
    ("AI Engineer", "0-2 years experience", 0),
    ("AI Engineer", "Experience: 5 to 8 yrs", 5),
    ("Software Engineer Intern", "Join us for 6 months.", 0),
    ("Data Scientist", "Must be 18 years of age. 2 year bond.", None),
    ("Python Developer (2-4 yrs)", "", 2),
    ("Engineer", "5+ years of experience is a plus. Freshers welcome.", 0),
    ("Engineer", "Bachelor's degree. 4+ yrs in software development", 4),
    ("Engineer", "We have been building for the past 10 years.", None),
    ("Engineer", "3+ years of non-internship professional software development experience", 3),
    ("Engineer", "Freshers please excuse. Strong SQL.", None),
    ("AI Engineer", "Open to the 2026 batch", 0),
]
LOCATIONS = [("Vancouver, BC, CA", False), ("Austin, TX, US", False), ("Toronto, Canada", False), ("San Jose, CA", False),
             ("Indianapolis, IN", False), ("Remote (Canada)", False), ("Pune, MH, IN", True), ("Hoodi, Bangalore", True),
             ("Panaji, North Goa", True), ("Hosur, India", True), ("Remote", True), ("Remote, worldwide", True), (None, True),
             ("Springfield", False)]
SHINE = """<article class="result-card_card__x"><meta itemProp="url" content="https://www.shine.com/jobs/ml-engineer/acme/1"/>
<span class="result-card_company__a">Acme</span><span class="result-card_posted__a">2 days ago</span></div>
<h2 class="result-card_role__a"><a href="/jobs/ml-engineer/acme/1?x=1">Machine Learning Engineer</a></h2>
<span class="result-card_meta-item__a"><span class="result-card_meta-text__a">0 to 4 Yrs</span></span>
<span class="result-card_meta-item__a"><span class="result-card_meta-text__a">Not Disclosed</span></span>
<span class="result-card_meta-item__a"><span class="result-card_meta-text__a">Pune</span></span></div>
<span class="result-card_skills-list__a"><span class="result-card_skills-item__a">Python</span></span></article>
<article class="result-card_card__x"><meta itemProp="url" content="https://www.shine.com/jobs/chef/hotel/2"/>
<span class="result-card_company__a">Hotel</span><span class="result-card_posted__a">today</span></div><h2><a>Head Chef</a></h2></article>"""


def job(**kw):
    base = dict(title="AI/ML Engineer", company="Acme", location="Pune, India", description="Python", experience=None, job_type=None,
                source="jsearch", description_quality="full", score_breakdown=None, approval_status="pending", status="To Apply")
    return SimpleNamespace(**{**base, **kw})


def context(handler):
    return FetchContext(client=httpx.Client(transport=httpx.MockTransport(handler)), request=lambda: None)


def run():
    check = Checker("RUNNING INDIA AND EXPERIENCE MATCHING TESTS")

    check.section("1. Reading the experience a posting asks for")
    for title, text, expected in EXPERIENCE:
        got = experience.read(title, text)
        check(got.min_years == expected, f"{expected} from '{(text or title)[:62]}'")

    check.section("2. India only")
    for place, ok in LOCATIONS:
        reason = fit.misfit(job(location=place, experience="Fresher"), FRESHER)
        check((reason is None) == ok, f"{place or 'no location'}: {'kept' if ok else 'left out'}")
    check(fit.misfit(job(location="Remote", description="You must be based in the United States."), FRESHER) is not None,
          "Remote, but only for people in the US: left out")
    check(geo.wants_only_india(["Remote"]) is False and geo.wants_only_india(["India", "Dubai"]) is False,
          "Someone who also wants other countries is not limited to India")

    check.section("3. A fresher's list")
    check("3+ years" in fit.misfit(job(description="Requires 3+ years of experience."), FRESHER), "3+ years: left out, with the reason")
    check(fit.misfit(job(title="Senior AI Engineer"), FRESHER) is not None, "Senior title: left out")
    check(fit.misfit(job(title="SDE IV (ML)"), FRESHER) is not None, "SDE IV counts as senior")
    check(fit.misfit(job(experience="Experienced professionals"), FRESHER) is not None, "'Experienced professionals': left out")
    check(fit.misfit(job(description_quality="snippet"), FRESHER) is not None, "Short ad that does not say: left out")
    show = FRESHER.model_copy(update={"unknown_experience": "show"})
    check(fit.misfit(job(description_quality="snippet"), show) is None, "...unless the user asks to see those")
    check(fit.misfit(job(), FRESHER) is None, "Full posting without a number: kept")
    senior = FRESHER.model_copy(update={"max_years_experience": 6})
    check(fit.misfit(job(title="Senior AI Engineer", description="5+ years of experience"), senior) is None, "Same jobs fit someone with 6 years")

    check.section("4. Saved jobs that no longer fit")
    db = Session()
    db.add_all([models.Job(title="AI Engineer", company="A", location="Pune, India", description="Freshers can apply", score=8.0),
                models.Job(title="AI Engineer", company="B", location="Pune, India", description="5+ years of experience", score=9.5),
                models.Job(title="AI Engineer", company="C", location="Seattle, WA", description="Freshers can apply", score=9.4),
                models.Job(title="AI Engineer", company="D", location="Pune, India", description="5+ years of experience", score=9.0,
                           approval_status="approved")])
    db.commit()
    import os
    os.environ["AUTH_ENABLED"] = "false"
    api = TestClient(app)
    api.put("/api/settings", json=FRESHER.model_dump())
    rows = {j["company"]: j for j in api.get("/api/jobs").json()}
    check(rows["A"]["fits"] and not rows["B"]["fits"] and not rows["C"]["fits"], "The list marks what fits; nothing is deleted")
    check("5+ years" in rows["B"]["fit_reason"], f"With a plain reason: {rows['B']['fit_reason']}")
    check(rows["D"]["fits"], "A job the user approved always stays")
    check([j["company"] for j in api.get("/api/jobs/top").json()] == ["D", "A"], "Top jobs only shows fitting ones")
    check(api.get("/api/settings").json()["unknown_experience"] == "hide", "The new setting is saved")

    check.section("5. Shine")
    cards = parse_listing(SHINE)
    check(cards[0]["experience"] == "0 to 4 Yrs" and cards[0]["location"] == "Pune" and cards[0]["skills"] == ["Python"], "Card fields read")
    query = SourceQuery(role="AI/ML Engineer", locations=["Pune", "Remote", "India"], max_years=0)
    check(listing_urls(query)[0].endswith("/machine-learning-fresher-jobs") and listing_urls(query)[-1].endswith("-jobs-in-pune"),
          "Freshers get the fresher pages, plus their first city")
    seen = []
    def shine(request):
        seen.append(request)
        return httpx.Response(200, text=SHINE)
    from unittest.mock import patch
    with patch("services.sources.shine.time.sleep"):
        jobs = ShineSource().fetch(query, context(shine))
    check(len(jobs) == 1 and jobs[0].location == "Pune" and jobs[0].source == "shine", "Unrelated cards dropped, repeats merged")
    check(all("?" not in str(r.url) for r in seen), "Only clean listing URLs are requested")

    check.section("6. SmartRecruiters")
    def smart(request):
        if request.url.path.endswith("/postings"):
            if COMPANIES[0][0] not in request.url.path:
                return httpx.Response(200, json={"content": []})
            assert request.url.params["country"] == "in"
            return httpx.Response(200, json={"content": [
                {"id": "1", "name": "AI Engineer", "experienceLevel": {"id": "entry_level"}},
                {"id": "2", "name": "AI Engineer Lead", "experienceLevel": {"id": "mid_senior_level"}}]})
        return httpx.Response(200, json={"id": "1", "name": "AI Engineer", "experienceLevel": {"id": "entry_level"}, "postingUrl": "https://x/1",
                                         "location": {"city": "Pune", "fullLocation": "Pune, MH, India"}, "releasedDate": "2026-12-24T14:05:27.223Z",
                                         "jobAd": {"sections": {"jobDescription": {"text": "<p>Build models</p>"}}}})
    with patch("services.sources.smartrecruiters.time.sleep"):
        jobs = SmartRecruitersSource().fetch(query, context(smart))
    check(len(jobs) == 1 and jobs[0].experience == "Fresher" and "Build models" in jobs[0].description, "Entry-level opened, senior one skipped")

    check.section("7. Himalayas")
    def himalayas(request):
        assert request.url.params["country"] == "IN" and request.url.params["seniority"] == "Entry-level"
        base = {"companyName": "Co", "description": "<p>ML</p>", "seniority": ["Entry-level"], "guid": "g", "applicationLink": "https://h/1"}
        return httpx.Response(200, json={"jobs": [{**base, "title": "ML Engineer", "locationRestrictions": ["India"]},
                                                  {**base, "title": "AI Engineer", "locationRestrictions": ["Canada"]},
                                                  {**base, "title": "ML Trainee", "locationRestrictions": []}]})
    jobs = HimalayasSource().fetch(query, context(himalayas))
    check([j.location for j in jobs] == ["India (Remote)", "Remote, worldwide"], "Canada-only job dropped; worldwide kept")

    names = [s.name for s in registry.ALL_SOURCES if s.default_enabled]
    check({"shine", "internshala", "smartrecruiters", "himalayas"} <= set(names), "New India sources are on by default")
    check.done("INDIA AND EXPERIENCE MATCHING") if hasattr(check, "done") else None


if __name__ == "__main__":
    run()
