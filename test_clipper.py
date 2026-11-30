import json
import math
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

# Provide a lightweight pure-Python numpy stub when numpy is absent in the test container.
try:
    import numpy as _np  # noqa: F401
except ModuleNotFoundError:
    np_mod = types.ModuleType("numpy")

    class FakeArray(list):
        @property
        def shape(self):
            return (len(self),)

        def astype(self, _dtype=None):
            return FakeArray(float(x) for x in self)

        def std(self):
            if not self:
                return 0.0
            m = sum(self) / len(self)
            return math.sqrt(sum((x - m) ** 2 for x in self) / len(self))

        def mean(self):
            return sum(self) / len(self) if self else 0.0

        def max(self):
            return max(self) if self else 0.0

        def __sub__(self, other):
            if isinstance(other, (int, float)):
                return FakeArray(x - other for x in self)
            return FakeArray(a - b for a, b in zip(self, other))

        def __add__(self, other):
            if isinstance(other, (int, float)):
                return FakeArray(x + other for x in self)
            return FakeArray(a + b for a, b in zip(self, other))

        def __radd__(self, other):
            return self.__add__(other)

        def __mul__(self, other):
            if isinstance(other, (int, float)):
                return FakeArray(x * other for x in self)
            return FakeArray(a * b for a, b in zip(self, other))

        def __rmul__(self, other):
            return self.__mul__(other)

        def __truediv__(self, other):
            if isinstance(other, (int, float)):
                return FakeArray(x / other for x in self)
            return FakeArray(a / b for a, b in zip(self, other))

    np_mod.float32 = float
    np_mod.int16 = int
    np_mod.zeros = lambda n, dtype=float: FakeArray([0.0] * int(n))
    np_mod.ones = lambda n, dtype=float: FakeArray([1.0] * int(n))
    np_mod.asarray = lambda x, dtype=float: FakeArray(float(v) for v in x)
    np_mod.pad = lambda x, pad_w, mode="edge": FakeArray(
        [x[0]] * pad_w[0] + list(x) + [x[-1]] * pad_w[1]
    )

    def _convolve(xp, kernel, mode="valid"):
        k = len(kernel)
        out = []
        for i in range(len(xp) - k + 1):
            out.append(sum(xp[i + j] * kernel[j] for j in range(k)))
        return FakeArray(out)

    np_mod.convolve = _convolve
    np_mod.argsort = lambda x: sorted(range(len(x)), key=lambda i: x[i])
    sys.modules["numpy"] = np_mod

import clipper


class TestConfigAnd404Prevention(unittest.TestCase):
    def setUp(self):
        self._orig_env = os.environ.copy()
        for k in list(os.environ):
            if k.startswith(("LLM_", "GEMINI_", "STT_", "GROQ_", "OPENAI_")):
                os.environ.pop(k, None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._orig_env)

    def test_normalize_gemini_urls(self):
        u, notes = clipper.normalize_base_url("https://generativelanguage.googleapis.com/v1beta")
        self.assertEqual(u, "https://generativelanguage.googleapis.com/v1beta/openai/")
        self.assertTrue(notes)

        u2, _ = clipper.normalize_base_url("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions")
        self.assertEqual(u2, "https://generativelanguage.googleapis.com/v1beta/openai/")

        u3, notes3 = clipper.normalize_base_url("")
        self.assertEqual(u3, "")
        self.assertEqual(notes3, [])

    def test_resolve_llm_config_avoids_silent_ollama_404(self):
        # Previously: setting LLM_API_KEY without LLM_BASE_URL silently targeted localhost:11434
        os.environ["LLM_API_KEY"] = "AIzaSyFakeGoogleKey123456"
        cfg = clipper.resolve_llm_config()
        self.assertEqual(cfg["base_url"], "https://generativelanguage.googleapis.com/v1beta/openai/")
        self.assertEqual(cfg["model"], "gemini-2.5-flash")
        self.assertEqual(cfg["reasoning"], "low")

        # Non-AIza key without LLM_BASE_URL must fail fast instead of falling back to localhost:11434
        os.environ["LLM_API_KEY"] = "sk-custom-key"
        with self.assertRaises(ValueError):
            clipper.resolve_llm_config()

    def test_resolve_llm_config_strips_models_prefix_and_quotes(self):
        os.environ["LLM_BASE_URL"] = '"https://generativelanguage.googleapis.com/v1beta"'
        os.environ["LLM_API_KEY"] = "AIzaTest"
        os.environ["LLM_MODEL"] = "models/gemini-2.5-flash"
        cfg = clipper.resolve_llm_config()
        self.assertEqual(cfg["base_url"], "https://generativelanguage.googleapis.com/v1beta/openai/")
        self.assertEqual(cfg["model"], "gemini-2.5-flash")

    def test_load_dotenv_does_not_override_existing_env(self):
        with tempfile.TemporaryDirectory() as td:
            env_path = Path(td) / ".env"
            env_path.write_text(
                'LLM_API_KEY="from-dotenv"\n'
                "LLM_MODEL=gemini-2.5-flash\n"
                "# comment\n",
                encoding="utf-8",
            )
            os.environ["LLM_API_KEY"] = "from-powershell"
            clipper.load_dotenv_file([env_path])
            self.assertEqual(os.environ["LLM_API_KEY"], "from-powershell")
            self.assertEqual(os.environ["LLM_MODEL"], "gemini-2.5-flash")

    def test_llm_call_fails_fast_on_404_without_sleeping(self):
        class Err404(Exception):
            status_code = 404

        client = mock.Mock()
        client.base_url = "https://generativelanguage.googleapis.com/v1beta/openai/"
        client.chat.completions.create.side_effect = Err404("404 model not found")

        with mock.patch("time.sleep") as sleep_mock:
            data, ok = clipper.llm_call(client, "bad-model", "hello")
        self.assertFalse(ok)
        self.assertIsNone(data)
        self.assertEqual(client.chat.completions.create.call_count, 1)
        sleep_mock.assert_not_called()

    def test_resolve_stt_config_groq_shortcut(self):
        os.environ["GROQ_API_KEY"] = "gsk_test123"
        cfg = clipper.resolve_stt_config("auto", "small")
        self.assertEqual(cfg["backend"], "api")
        self.assertEqual(cfg["base_url"], "https://api.groq.com/openai/v1")
        self.assertEqual(cfg["model"], "whisper-large-v3-turbo")

        local_cfg = clipper.resolve_stt_config("local", "base")
        self.assertEqual(local_cfg["backend"], "local")
        self.assertEqual(local_cfg["model"], "base")

    def test_verify_llm_auto_switches_flash_model_on_404(self):
        class Err404(Exception):
            status_code = 404

        client = mock.Mock()
        client.models.list.return_value = types.SimpleNamespace(data=[
            types.SimpleNamespace(id="models/gemini-2.5-flash"),
            types.SimpleNamespace(id="models/gemini-3.5-flash"),
            types.SimpleNamespace(id="models/gemini-3.5-flash-tts"),
        ])

        def fake_create(**kw):
            if kw["model"] == "gemini-2.5-flash":
                raise Err404("models/gemini-2.5-flash is no longer available to new users")
            return types.SimpleNamespace(choices=[])

        client.chat.completions.create.side_effect = fake_create
        cfg = {
            "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
            "api_key": "AIzaTest",
            "model": "gemini-2.5-flash",
            "reasoning": "low",
            "is_gemini": True,
        }
        out_client = clipper.verify_llm(client, cfg)
        self.assertIs(out_client, client)
        self.assertEqual(cfg["model"], "gemini-3.5-flash")

    def test_verify_llm_switches_to_vertex_express_for_aq_key(self):
        class Err404(Exception):
            status_code = 404

        client = mock.Mock()
        client.chat.completions.create.side_effect = Err404("404")
        client.models.list.side_effect = Err404("404")

        cfg = {
            "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
            "api_key": "AQ.Ab8RN6FakeKey",
            "model": "gemini-2.5-flash",
            "reasoning": "low",
            "is_gemini": True,
        }
        fake_resp = mock.MagicMock()
        fake_resp.read.return_value = json.dumps({
            "candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": "OK"}]}}]
        }).encode("utf-8")
        fake_resp.__enter__.return_value = fake_resp

        with mock.patch("urllib.request.urlopen", return_value=fake_resp) as m_open:
            out_client = clipper.verify_llm(client, cfg)
        self.assertIsInstance(out_client, clipper.VertexExpressClient)
        self.assertEqual(cfg["base_url"], "https://aiplatform.googleapis.com/v1/publishers/google")
        self.assertIn("key=AQ.Ab8RN6FakeKey", m_open.call_args[0][0].full_url)

    def test_resolve_llm_config_uses_groq_key_when_llm_unset(self):
        os.environ["GROQ_API_KEY"] = "gsk_only_groq"
        cfg = clipper.resolve_llm_config()
        self.assertEqual(cfg["base_url"], "https://api.groq.com/openai/v1")
        self.assertEqual(cfg["model"], "openai/gpt-oss-120b")
        self.assertEqual(cfg["api_key"], "gsk_only_groq")

    def test_verify_llm_falls_back_to_groq_and_handles_403_without_unbound_error(self):
        class Err404(Exception):
            status_code = 404

        class Err403(Exception):
            status_code = 403

        os.environ["GROQ_API_KEY"] = "gsk_fallback"
        client = mock.Mock()
        client.chat.completions.create.side_effect = Err403("403 forbidden")

        fake_gclient = mock.Mock()
        fake_gclient.models.list.return_value = types.SimpleNamespace(data=[
            types.SimpleNamespace(id="whisper-large-v3-turbo"),
            types.SimpleNamespace(id="qwen/qwen3.8-27b"),
        ])

        def fake_groq_create(**kw):
            if kw["model"] == "qwen/qwen3.8-27b":
                return types.SimpleNamespace(choices=[])
            raise Err404("model not found")

        fake_gclient.chat.completions.create.side_effect = fake_groq_create
        fake_openai_mod = types.SimpleNamespace(OpenAI=mock.Mock(return_value=fake_gclient))

        cfg = {
            "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
            "api_key": "AQ.Ab8RN6BillingDisabled",
            "model": "gemini-2.5-flash",
            "reasoning": "low",
            "is_gemini": True,
        }
        with mock.patch.dict(sys.modules, {"openai": fake_openai_mod}):
            out_client = clipper.verify_llm(client, cfg)
        self.assertIs(out_client, fake_gclient)
        self.assertEqual(cfg["base_url"], "https://api.groq.com/openai/v1")
        self.assertEqual(cfg["model"], "qwen/qwen3.8-27b")


class TestPeakPipelineAndCaching(unittest.TestCase):
    def test_merge_intervals_and_peak_windows(self):
        merged = clipper.merge_intervals([(10, 50), (45, 90), (200, 260), (265, 310)], gap=10)
        self.assertEqual(merged, [(10, 90), (200, 310)])

        wins = clipper.peak_windows([100, 160, 1000], duration=1030, before=50, after=50)
        # [50, 150] and [110, 210] overlap -> merged into (50, 210); (950, 1030) clamped to duration
        self.assertEqual(wins, [(50, 210), (950, 1030)])

    def test_pre_signal_and_hype_rerank(self):
        duration = 600
        db = clipper.np.asarray([-30.0] * duration)
        # Spike A at 120s (loudness), Spike B at 360s (slightly quieter, huge hype words)
        for t in range(115, 126):
            db[t] = -8.0
        for t in range(355, 366):
            db[t] = -10.0

        pre = clipper.build_pre_signal(db, None, duration)
        pre_peaks = clipper.pick_peaks(pre, 2)
        self.assertTrue(any(abs(p - 120) <= 5 for p in pre_peaks))
        self.assertTrue(any(abs(p - 360) <= 5 for p in pre_peaks))

        words = [{"s": 358.0 + i * 0.4, "e": 358.3 + i * 0.4, "w": w}
                 for i, w in enumerate(["omg", "bro", "insane", "wtf", "crazy", "lmao"])]
        full_sig = clipper.build_signal(db, words, None, duration)
        reranked = sorted(pre_peaks, key=lambda p: float(full_sig[p]), reverse=True)
        # Hype words around 360s should boost it above 120s
        self.assertLess(abs(reranked[0] - 360), 10)

    def test_extract_stt_words_and_segment_fallback(self):
        resp_words = types.SimpleNamespace(words=[
            types.SimpleNamespace(word="hello", start=0.2, end=0.5),
            types.SimpleNamespace(word="world!", start=0.6, end=1.0),
        ])
        out = clipper.extract_stt_words(resp_words, offset=100.0)
        self.assertEqual(out, [
            {"s": 100.2, "e": 100.5, "w": "hello"},
            {"s": 100.6, "e": 101.0, "w": "world!"},
        ])

        resp_segs = {"segments": [{"start": 1.0, "end": 3.0, "text": "no way bro"}]}
        out_fb = clipper.extract_stt_words(resp_segs, offset=50.0)
        self.assertEqual(len(out_fb), 3)
        self.assertEqual([w["w"] for w in out_fb], ["no", "way", "bro"])
        self.assertAlmostEqual(out_fb[0]["s"], 51.0, places=2)
        self.assertAlmostEqual(out_fb[-1]["e"], 53.0, places=2)

    def test_covering_cache_and_llm_cache(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            (work / "tx_local_small_100_250.json").write_text(
                json.dumps([{"s": 120.0, "e": 120.5, "w": "boom"}, {"s": 240.0, "e": 240.5, "w": "late"}]),
                encoding="utf-8",
            )
            words, hit = clipper.load_covering_cache(work, "local_small", 110, 210)
            self.assertTrue(hit)
            self.assertEqual(len(words), 1)
            self.assertEqual(words[0]["w"], "boom")

            # Source change must clear tx_ and llm_ caches too
            (work / "source_key.txt").write_text("url|old", encoding="utf-8")
            (work / "llm_gemini-2.5-flash_120.json").write_text("{}", encoding="utf-8")
            clipper.check_cache(work, "url|new")
            self.assertFalse((work / "tx_local_small_100_250.json").exists())
            self.assertFalse((work / "llm_gemini-2.5-flash_120.json").exists())

    def test_judge_peak_uses_cache_on_rerun(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            sents = [
                {"s": 90.0, "e": 100.0, "t": "Wait what is happening?", "words": []},
                {"s": 100.5, "e": 115.0, "t": "Oh my god no way!", "words": []},
                {"s": 115.5, "e": 130.0, "t": "We actually did it!", "words": []},
            ]
            client = mock.Mock()
            client.base_url = "https://generativelanguage.googleapis.com/v1beta/openai/"
            client.chat.completions.create.return_value = types.SimpleNamespace(
                choices=[types.SimpleNamespace(
                    finish_reason="stop",
                    message=types.SimpleNamespace(content=json.dumps({
                        "clip": {
                            "title": "Clutch Win",
                            "category": "clutch",
                            "hook_start": 90.0,
                            "clip_end": 130.0,
                            "score": 9,
                            "hook_text": "NO WAY WE WON",
                            "why": "insane comeback",
                            "editing_tip": "zoom on face",
                        }
                    }))
                )]
            )

            c1, ok1, made1 = clipper.judge_peak(client, "gemini-2.5-flash", 110, sents, 2.5, work=work)
            self.assertTrue(ok1)
            self.assertTrue(made1)
            self.assertEqual(c1["llm_score"], 9)

            # Second call with same work dir should hit cache and NOT call client again
            c2, ok2, made2 = clipper.judge_peak(client, "gemini-2.5-flash", 110, sents, 2.5, work=work)
            self.assertTrue(ok2)
            self.assertFalse(made2)
            self.assertEqual(c2["title"], "Clutch Win")
            self.assertEqual(client.chat.completions.create.call_count, 1)

    def test_get_chat_counts_times_out_cleanly(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            part = work / "chat.live_chat.json.part"
            part.write_text("partial", encoding="utf-8")

            proc = mock.Mock()
            proc.poll.return_value = None
            with mock.patch("subprocess.Popen", return_value=proc), \
                 mock.patch("time.time", side_effect=[0.0, 2.0]), \
                 mock.patch("time.sleep"):
                res = clipper.get_chat_counts("https://youtu.be/abc", work, duration=100, timeout=1)
            self.assertIsNone(res)
            proc.terminate.assert_called_once()
            self.assertFalse(part.exists())

    def test_judge_peak_handles_short_clips_flat_json_and_rejudge(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            # Only 2 sentences in window (>= 12 words), 18s span (previously rejected by len<3 and MIN_DUR=25)
            sents = [
                {"s": 100.0, "e": 108.0, "t": "Wait did you actually just see that happen right now", "words": []},
                {"s": 108.5, "e": 118.0, "t": "No way that is honestly one of the funniest moments", "words": []},
            ]
            client = mock.Mock()
            client.base_url = "https://api.groq.com/openai/v1"
            client.chat.completions.create.return_value = types.SimpleNamespace(
                choices=[types.SimpleNamespace(
                    finish_reason="stop",
                    message=types.SimpleNamespace(content=json.dumps({
                        "title": "Funny Moment",
                        "hook_start": 100.0,
                        "clip_end": 118.0,
                        "score": 8,
                    }))
                )]
            )
            c1, ok1, made1 = clipper.judge_peak(client, "openai/gpt-oss-120b", 110, sents, 2.0, work=work)
            self.assertTrue(ok1)
            self.assertTrue(made1)
            self.assertEqual(c1["title"], "Funny Moment")

            # Rejudge=True should ignore cached JSON and call client again
            c2, ok2, made2 = clipper.judge_peak(client, "openai/gpt-oss-120b", 110, sents, 2.0, work=work, rejudge=True)
            self.assertTrue(ok2)
            self.assertTrue(made2)
            self.assertEqual(client.chat.completions.create.call_count, 2)

    def test_judge_peaks_batch_and_short_clip_rescue(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            sents = [
                {"s": 95.0, "e": 100.0, "t": "No shot that boss hits me right through the pillar.", "words": []},
                {"s": 101.0, "e": 106.0, "t": "Wait what just happened to my health bar?!", "words": []},
                {"s": 295.0, "e": 302.0, "t": "Wait did he actually drop a legendary key right there.", "words": []},
                {"s": 302.5, "e": 308.0, "t": "Oh my god no way let us go!", "words": []},
            ]
            client = mock.Mock()
            client.base_url = "https://generativelanguage.googleapis.com/v1beta/openai/"
            client.chat.completions.create.return_value = types.SimpleNamespace(
                choices=[types.SimpleNamespace(
                    finish_reason="stop",
                    message=types.SimpleNamespace(content=json.dumps({
                        "results": [
                            {
                                "peak_index": 1,
                                "clip": {
                                    "title": "Boss Pillar Bug",
                                    "hook_start": 95.0,
                                    "clip_end": 104.0,  # ~9-11s speech, rescued to >= 15s
                                    "score": 8,
                                },
                            },
                            {
                                "peak_index": 2,
                                "clip": {
                                    "title": "Legendary Drop",
                                    "hook_start": 295.0,
                                    "clip_end": 308.0,
                                    "score": 9,
                                },
                            },
                        ]
                    }))
                )]
            )
            res, made_api = clipper.judge_peaks_batch(
                client, "gemini-3.6-flash", [(100, 3.0), (300, 4.0)], sents,
                work=work, min_dur=15, max_dur=65
            )
            self.assertTrue(made_api)
            # Both peaks scored in a SINGLE batched API call!
            self.assertEqual(client.chat.completions.create.call_count, 1)
            c1, ok1, _ = res[100]
            c2, ok2, _ = res[300]
            self.assertTrue(ok1 and ok2)
            self.assertIsNotNone(c1)
            self.assertGreaterEqual(c1["end"] - c1["start"], 15.0)
            self.assertEqual(c2["title"], "Legendary Drop")

            # Subsequent batch call hits per-peak caches -> 0 API calls
            res2, made_api2 = clipper.judge_peaks_batch(
                client, "gemini-3.6-flash", [(100, 3.0), (300, 4.0)], sents,
                work=work, min_dur=15, max_dur=65
            )
            self.assertFalse(made_api2)
            self.assertEqual(client.chat.completions.create.call_count, 1)

            # When batch LLM call fails (e.g., 429 exhausted), do NOT fire per-peak fallback calls
            with mock.patch.object(clipper, "llm_call", return_value=(None, False)) as m_llm:
                res_fail, made_api3 = clipper.judge_peaks_batch(
                    client, "gemini-3.6-flash", [(100, 3.0), (300, 4.0)], sents,
                    work=work, rejudge=True, min_dur=15, max_dur=65
                )
            self.assertTrue(made_api3)
            self.assertEqual(m_llm.call_count, 1)
            self.assertEqual(res_fail[100], (None, False, True))
            self.assertEqual(res_fail[300], (None, False, True))


class TestMultiPlatformGpuAndScrollStoppers(unittest.TestCase):
    def test_detect_platform_and_twitch_chat_gql(self):
        self.assertEqual(clipper.detect_platform("https://www.twitch.tv/videos/234567890"), "twitch_vod")
        self.assertEqual(clipper.detect_platform("https://clips.twitch.tv/FunnyClip"), "twitch_clip")
        self.assertEqual(clipper.detect_platform("https://youtu.be/abc123"), "youtube")
        self.assertEqual(clipper.detect_platform("https://kick.com/streamer/vod"), "kick")
        self.assertEqual(clipper.parse_twitch_vod_id("https://www.twitch.tv/videos/234567890?t=1h"), "234567890")

        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            edges = [
                {"cursor": "c1", "node": {"contentOffsetSeconds": s}}
                for s in ([12] * 30 + [45] * 25)
            ]
            fake_resp = mock.MagicMock()
            fake_resp.read.return_value = json.dumps({
                "data": {"video": {"comments": {"edges": edges, "pageInfo": {"hasNextPage": False}}}}
            }).encode("utf-8")
            fake_resp.__enter__.return_value = fake_resp

            with mock.patch("urllib.request.urlopen", return_value=fake_resp):
                counts = clipper.get_chat_counts("https://www.twitch.tv/videos/234567890", work, duration=100, timeout=10)
            self.assertIsNotNone(counts)
            self.assertEqual(int(counts[12]), 30)
            self.assertTrue((work / "chat_twitch_234567890.json").exists())

    def test_campaign_context_and_custom_override(self):
        ctx = clipper.build_campaign_context("variety_gaming_rage")
        self.assertEqual(ctx["preset"]["zoom_punch"], "snap")
        self.assertIsNotNone(ctx["hype_re"].search("clip that rage right now"))

        with tempfile.TemporaryDirectory() as td:
            cj = Path(td) / "brief.json"
            cj.write_text(json.dumps({"extra_hype": ["bananapancake"], "min_score": 8}), encoding="utf-8")
            custom = clipper.build_campaign_context("custom", str(cj))
            self.assertEqual(custom["preset"]["min_score"], 8)
            self.assertIsNotNone(custom["hype_re"].search("bananapancake"))

    def test_transcribe_intervals_recovers_midrun_cuda_oom_to_cpu(self):
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            audio = work / "audio.webm"
            audio.write_bytes(b"fake")

            gpu_model = mock.Mock()
            gpu_model.transcribe.side_effect = RuntimeError("CUDA failed with error out of memory")
            cpu_model = mock.Mock()
            cpu_model.transcribe.return_value = (
                [types.SimpleNamespace(words=[types.SimpleNamespace(start=1.0, end=1.4, word="clutch")])],
                types.SimpleNamespace(language="en"),
            )

            def fake_load(size, dev):
                if dev == "cpu":
                    return cpu_model, "cpu", size
                return gpu_model, "cuda", size

            pcm = [0.1] * 32000
            with mock.patch.object(clipper, "load_model", side_effect=fake_load), \
                 mock.patch.object(clipper, "slice_audio_pcm", return_value=pcm):
                words = clipper.transcribe_intervals(
                    audio, work, {"backend": "local", "model": "small", "tag": "local_small"},
                    [(100, 120)], device="auto", language="en"
                )
            self.assertEqual(len(words), 1)
            self.assertEqual(words[0]["w"], "clutch")
            self.assertAlmostEqual(words[0]["s"], 101.0, places=2)

    def test_scroll_stopper_filter_ass_and_sfx(self):
        fc = clipper.build_render_filter(layout="crop", has_audio=False, zoom_punch="snap", has_sfx=True)
        self.assertIn("setpts=PTS-STARTPTS", fc)
        self.assertIn("anullsrc=r=48000:cl=stereo", fc)
        self.assertIn("amix=inputs=2:duration=first:normalize=0", fc)
        self.assertIn("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920", fc)
        self.assertIn("eval=frame", fc)

        with tempfile.TemporaryDirectory() as td:
            ass_path = Path(td) / "captions.ass"
            sfx_path = Path(td) / "hook.wav"
            clip = {"start": 10.0, "end": 28.0, "hook_text": "WAIT FOR IT"}
            sents = [{"s": 10.0, "e": 12.0, "words": [{"s": 10.2, "e": 10.6, "w": "oh"}, {"s": 10.7, "e": 11.0, "w": "no"}]}]
            clipper.make_ass(ass_path, clip, sents, origin=10.0, hook_style="kinetic_banner")
            txt = ass_path.read_text(encoding="utf-8")
            self.assertIn("\\fscx104\\fscy104", txt)
            self.assertIn("\\fscx112\\fscy112", txt)
            self.assertIn("WAIT FOR IT", txt)

            out_wav = clipper.generate_hook_sfx("impact_boom", sfx_path)
            self.assertTrue(out_wav.exists())
            self.assertGreater(out_wav.stat().st_size, 10000)

    def test_split_cam_caption_templates_and_backup_restore(self):
        fc = clipper.build_render_filter(
            layout="split_cam",
            has_audio=True,
            zoom_punch="snap",
            has_sfx=False,
            fps=60,
            cam_crop={"x": 0.02, "y": 0.60, "w": 0.25, "h": 0.35},
            game_crop={"x": 0.12, "y": 0.0, "w": 0.76, "h": 1.0},
            split_ratio=0.40,
            zoom_intensity=1.18,
            audio_normalize=True,
        )
        self.assertIn("vstack=inputs=2", fc)
        self.assertIn("scale=1080:768", fc)
        self.assertIn("scale=1080:1152", fc)
        self.assertIn("loudnorm=I=-14", fc)
        self.assertIn("1.180-0.180", fc)

        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            ass_path = out_dir / "cap.ass"
            clip = {"start": 10.0, "end": 28.0, "hook_text": "BOSS DOWN"}
            sents = [{
                "s": 10.0,
                "e": 14.0,
                "words": [
                    {"s": 10.1, "e": 10.4, "w": "no"},
                    {"s": 10.5, "e": 10.8, "w": "way"},
                    {"s": 10.9, "e": 11.2, "w": "bro"},
                    {"s": 11.3, "e": 11.7, "w": "what"},
                ],
            }]
            clipper.make_ass(
                ass_path, clip, sents, origin=10.0,
                caption_template="boxed_dark", caption_position="middle",
                caption_accent="#38BDF8", words_per_line=2,
                hook_duration=3.2, creator_tag="@clipforge"
            )
            ass_txt = ass_path.read_text(encoding="utf-8")
            self.assertIn("BorderStyle,Outline", ass_txt)
            self.assertIn("@clipforge", ass_txt)
            self.assertIn("0:00:03.20", ass_txt)

            # Backup + restore swap verification
            active_mp4 = out_dir / "clip01_boss_down.mp4"
            active_mp4.write_bytes(b"OLD_GOOD_RENDER_" * 400)
            bak = clipper.create_render_backup(active_mp4, out_dir)
            self.assertIsNotNone(bak)
            active_mp4.write_bytes(b"NEW_EDITED_RENDER_" * 400)

            clips_meta = [{
                "index": 1,
                "title": "Boss Down",
                "start": 10.0,
                "end": 28.0,
                "file": str(active_mp4),
                "backup_file": str(bak),
            }]
            (out_dir / "clips.json").write_text(json.dumps(clips_meta), encoding="utf-8")
            clipper.restore_clip_backup(out_dir, 1)
            self.assertTrue(active_mp4.read_bytes().startswith(b"OLD_GOOD_RENDER_"))
            self.assertTrue(bak.read_bytes().startswith(b"NEW_EDITED_RENDER_"))

    def test_stt_key_validation_and_error_masking(self):
        env_patch = {
            "LLM_API_KEY": "AQ.Ab8RN6TestLLMKey1234",
            "GROQ_API_KEY": "MY_GROQ_API_KEY",
            "STT_API_KEY": "",
            "STT_BASE_URL": "",
            "OPENAI_API_KEY": "",
        }
        with mock.patch.dict(os.environ, env_patch, clear=False):
            cfg = clipper.resolve_stt_config("auto", "small")
            self.assertEqual(cfg["backend"], "local")

        with mock.patch.dict(os.environ, {**env_patch, "GROQ_API_KEY": "AQ.Ab8RN6GoogleKeyFWjw"}, clear=False):
            cfg_google = clipper.resolve_stt_config("auto", "small")
            self.assertEqual(cfg_google["backend"], "local")

        err = types.SimpleNamespace(status_code=401)
        err_str = clipper.explain_http_error(
            err, "audio/transcriptions", "https://api.groq.com/openai/v1/", "whisper-large-v3-turbo",
            api_key="gsk_test1234567890"
        )
        self.assertIn("gsk_...7890", err_str)
        self.assertNotIn("AQ.", err_str)

    def test_detect_person_crop_safe_fallback_and_bounds(self):
        res = clipper.detect_person_crop("nonexistent_video_file.mp4", t_sec=2.0)
        self.assertIn("cam_crop", res)
        self.assertIn("game_crop", res)
        self.assertEqual(res["cam_crop"], clipper.DEFAULT_CAM_CROP)
        self.assertEqual(res["confidence"], 0.0)

        # Verify dark/black initial frame (mean < 12) is skipped cleanly
        with tempfile.TemporaryDirectory() as td:
            vid = Path(td) / "intro_black.mp4"
            vid.write_bytes(b"fake")
            black_bytes = bytes([0, 0, 0] * (320 * 180))
            call_offsets = []

            def fake_subproc(cmd, capture_output=True, timeout=12):
                ss_idx = cmd.index("-ss") + 1
                ss_val = float(cmd[ss_idx])
                call_offsets.append(ss_val)
                return types.SimpleNamespace(returncode=0, stdout=black_bytes)

            if hasattr(clipper.np, "frombuffer"):
                with mock.patch("subprocess.run", side_effect=fake_subproc):
                    out = clipper.detect_person_crop(vid, t_sec=0.0)
                # t_sec < 0.5 should skip 0.0 and probe offsets starting at 2.5s
                self.assertEqual(call_offsets, [2.5, 5.0, 8.0, 12.0])
                self.assertEqual(out["confidence"], 0.0)

                # Mock OpenCV frontal face detection on bright frame -> verifies generous full-webcam bounds
                bright_bytes = bytes([80, 90, 100] * (320 * 180))
                cascade_file = Path(td) / "haarcascade_frontalface_default.xml"
                cascade_file.write_text("<opencv_storage/>", encoding="utf-8")

                class FakeCascade:
                    def __init__(self, _p):
                        pass

                    def detectMultiScale(self, _gray, **_kw):
                        # Bottom-left face around 14% X, 72% Y (320x180 scale)
                        return [(36, 120, 20, 20)]

                fake_cv2 = types.SimpleNamespace(
                    COLOR_RGB2GRAY=1,
                    data=types.SimpleNamespace(haarcascades=str(td)),
                    CascadeClassifier=FakeCascade,
                    cvtColor=lambda frm, _code: frm,
                )
                with mock.patch("subprocess.run", return_value=types.SimpleNamespace(returncode=0, stdout=bright_bytes)), \
                     mock.patch.dict(sys.modules, {"cv2": fake_cv2}):
                    cv_out = clipper.detect_person_crop(vid, t_sec=2.0)
                self.assertEqual(cv_out["method"], "opencv_face")
                self.assertEqual(cv_out["cam_crop"]["x"], 0.0)
                self.assertGreaterEqual(cv_out["cam_crop"]["w"], 0.24)
                self.assertGreaterEqual(cv_out["cam_crop"]["h"], 0.34)

    def test_facts_and_figures_preset_and_payoff_ass(self):
        ctx = clipper.build_campaign_context("facts_and_figures")
        self.assertEqual(ctx["preset"]["name"], "Facts, Figures & Q&A Reveals")
        self.assertEqual(ctx["preset"]["zoom_punch"], "slow_push")
        self.assertEqual(ctx["preset"]["hook_sfx"], "whoosh_riser")
        self.assertIn("payoff_text", ctx["system_prompt"])
        self.assertIsNotNone(ctx["hype_re"].search("Actually 40 percent cost $4 billion"))

        with tempfile.TemporaryDirectory() as td:
            ass_path = Path(td) / "qa.ass"
            clip = {
                "start": 0.0,
                "end": 20.0,
                "hook_text": "WHY DO 90% MISS THIS?",
                "payoff_text": "ANSWER: ONLY 3% PASSED",
            }
            sents = [{
                "s": 0.2,
                "e": 19.5,
                "words": [
                    {"s": 0.2, "e": 0.6, "w": "Why"},
                    {"s": 0.7, "e": 1.1, "w": "only"},
                    {"s": 18.2, "e": 19.0, "w": "three"},
                    {"s": 19.0, "e": 19.5, "w": "percent"},
                ],
            }]
            clipper.make_ass(
                ass_path,
                clip,
                sents,
                origin=0.0,
                hook_style="kinetic_banner",
                hook_duration=3.0,
            )
            txt = ass_path.read_text(encoding="utf-8")
            self.assertIn("WHY DO 90% MISS THIS?", txt)
            self.assertIn("ANSWER: ONLY 3% PASSED", txt)
            # Payoff reveals in final 2.6s -> 17.40 to 20.00
            self.assertIn("Dialogue: 1,0:00:17.40,0:00:20.00,Hook", txt)

    def test_headline_meme_watermark_reactions_music_and_encoders(self):
        # Headline & Meme FFmpeg vertical filter chains
        fc_head = clipper.build_render_filter(
            layout="headline", has_audio=True, zoom_punch="snap",
            has_sfx=True, zoom_at=10.5, has_music=True, music_db=-20.0
        )
        self.assertIn("pad=1080:1920:0:700:color=black", fc_head)
        self.assertIn("between(t,10.50,11.05)", fc_head)
        self.assertIn("adelay=10500|10500", fc_head)
        self.assertIn("sidechaincompress", fc_head)
        self.assertIn("volume=-20.0dB", fc_head)

        fc_meme = clipper.build_render_filter(layout="meme", has_audio=False, zoom_punch="off", has_music=True)
        self.assertIn("pad=1080:1920:0:720:color=black", fc_meme)

        self.assertEqual(clipper.encoder_attempt_order("qsv"), ["qsv"])
        self.assertEqual(clipper.encoder_attempt_order("amf"), ["amf"])
        self.assertEqual(clipper.encoder_attempt_order("videotoolbox"), ["videotoolbox"])
        self.assertEqual(clipper.encoder_attempt_order("cpu"), [])

        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            ass_path = d / "headline.ass"
            clip = {
                "start": 0.0,
                "end": 22.0,
                "headline": "HE LOST A *NO-HIT* RUN",
                "reactions": [{"t": 5.0, "text": "WHAT?!"}],
            }
            sents = [{"s": 0.5, "e": 3.0, "words": [{"s": 0.5, "e": 0.9, "w": "bro"}]}]
            clipper.make_ass(
                ass_path, clip, sents, origin=0.0, layout="headline",
                watermark_style="drift", watermark_text="@clipforge",
                watermark_opacity=0.25, watermark_size="large"
            )
            txt = ass_path.read_text(encoding="utf-8")
            self.assertIn("Style: Watermark,Segoe UI,48", txt)
            self.assertIn("Style: Headline", txt)
            self.assertIn(r"\move(240,1100,840,1150)", txt)
            self.assertIn(r"\c&H005533FF}NO-HIT", txt)
            self.assertIn("Dialogue: 3,0:00:05.00,0:00:06.35,React", txt)

            meme_ass = d / "meme.ass"
            clipper.make_ass(meme_ass, clip, sents, origin=0.0, layout="meme")
            self.assertIn("Dialogue: 2,0:00:00.00,0:00:22.00,MemeBox", meme_ass.read_text(encoding="utf-8"))

            bed = clipper.generate_music_bed("hype", d / "bed.wav", duration=2.0)
            self.assertTrue(bed.exists())
            self.assertGreater(bed.stat().st_size, 10000)

    def test_brain_seo_snap_launch_mode_and_bot_filter(self):
        ctx = clipper.build_campaign_context("variety_gaming_rage", launch_mode=True)
        self.assertIn("First-Look Launch Mode", ctx["system_prompt"])

        win = [
            {"s": 100.0, "e": 110.0, "t": "No way he misses right there.", "words": []},
            {"s": 110.5, "e": 122.0, "t": "Wait that actually ended the whole run!", "words": []},
        ]
        snapped = clipper._snap_clip_from_llm_dict({
            "clip": {
                "title": "Zero HP *Tragedy*",
                "category": "rage",
                "hook_start": 100.0,
                "clip_end": 122.0,
                "score": 9,
                "hook_text": "NO *WAY*",
                "headline": "ZERO HP *TRAGEDY*",
                "payoff_t": 112.0,
                "reactions": [{"t": 111.0, "text": "RIP"}],
                "brain": {"scroll_stop": 9, "emotion": 10, "surprise": 9, "humor": 8,
                          "clarity": 9, "payoff": 9, "talkability": 8, "shareability": 9, "rewatch": 9},
                "social_caption": "Wait for the last second 😭",
                "hashtags": ["#gaming", "shorts"],
                "tags": ["gaming", "boss fight"],
                "sensitive": True,
                "sensitive_reason": "Loud scream",
            }
        }, win, peak=110)
        self.assertIsNotNone(snapped)
        self.assertTrue(snapped["banger"])
        self.assertEqual(snapped["brain"]["emotion"], 10)
        self.assertEqual(snapped["payoff_t"], 12.0)
        self.assertEqual(snapped["reactions"], [{"t": 11.0, "text": "RIP"}])
        self.assertEqual(snapped["hashtags"], ["gaming", "shorts"])
        self.assertTrue(snapped["sensitive"])
        self.assertEqual(snapped["review_status"], "pending")

        # Verify Twitch chat GQL skips Nightbot/StreamElements bots
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            edges = (
                [{"cursor": "b1", "node": {"contentOffsetSeconds": 10, "commenter": {"login": "Nightbot"}}}] * 30
                + [{"cursor": "u1", "node": {"contentOffsetSeconds": 20, "commenter": {"login": "real_viewer"}}}] * 60
            )
            fake_resp = mock.MagicMock()
            fake_resp.read.return_value = json.dumps({
                "data": {"video": {"comments": {"edges": edges, "pageInfo": {"hasNextPage": False}}}}
            }).encode("utf-8")
            fake_resp.__enter__.return_value = fake_resp
            with mock.patch("urllib.request.urlopen", return_value=fake_resp):
                counts = clipper.fetch_twitch_chat_counts(
                    "https://www.twitch.tv/videos/777888999", work, duration=100, timeout=10
                )
            self.assertIsNotNone(counts)
            self.assertEqual(int(counts[10]), 0)
            self.assertEqual(int(counts[20]), 60)

    def test_log_fixes_gpu_auto_and_batch_null_rescue(self):
        # 1. Auto encoder attempts all GPU families before CPU fallback
        self.assertEqual(
            clipper.encoder_attempt_order("auto"),
            ["nvenc", "qsv", "amf", "videotoolbox", "vaapi"],
        )

        # 2. ytdlp_cmd passes --js-runtimes node when node exists on PATH
        with mock.patch("shutil.which", side_effect=lambda name: f"/usr/bin/{name}" if name in ("yt-dlp", "node") else None):
            cmd = clipper.ytdlp_cmd()
        self.assertIn("--js-runtimes", cmd)
        self.assertIn("node", cmd)

        # 3. fetch_section avoids CPU transcoding (--force-keyframes-at-cuts) and disables HTTP keepalive reuse
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            seen_cmds = []
            exp_a = max(0, 10 - clipper.SECTION_PAD)
            exp_b = 20 + clipper.SECTION_PAD + 1

            def fake_run(c, **_kw):
                seen_cmds.append(c)
                sec = work / f"sec01_{exp_a}_{exp_b}.mp4"
                sec.write_bytes(b"mp4data" * 50)

            with mock.patch.object(clipper, "run", side_effect=fake_run):
                out_path, base_s = clipper.fetch_section("https://youtu.be/abc", {"start": 10, "end": 20}, work, 1)
            self.assertTrue(out_path.name.startswith("sec01_"))
            self.assertEqual(base_s, float(exp_a))
            self.assertNotIn("--force-keyframes-at-cuts", seen_cmds[0])
            self.assertTrue(any("-http_persistent 0" in str(tok) for tok in seen_cmds[0]))

        # 4. judge_peaks_batch rescues null batch item using single-peak judge_peak for small local LLMs
        with tempfile.TemporaryDirectory() as td:
            work = Path(td)
            sents = [
                {"s": 95.0, "e": 100.0, "t": "No way that boss hit me through the wall right there.", "words": []},
                {"s": 100.5, "e": 106.0, "t": "Wait what just happened to my entire health bar!", "words": []},
                {"s": 295.0, "e": 302.0, "t": "Wait did he actually drop a secret legendary key right there.", "words": []},
                {"s": 302.5, "e": 308.0, "t": "Oh my god that actually saved the whole run let us go!", "words": []},
            ]
            batch_reply = {
                "results": [
                    {"peak_index": 1, "clip": {"title": "Boss Bug", "hook_start": 95.0, "clip_end": 106.0, "score": 8}},
                    {"peak_index": 2, "clip": None},
                ]
            }
            single_reply = {"clip": {"title": "Rescued Drop", "hook_start": 295.0, "clip_end": 308.0, "score": 9}}
            with mock.patch.object(clipper, "llm_call", side_effect=[(batch_reply, True), (single_reply, True)]) as m_llm:
                res, made_api = clipper.judge_peaks_batch(
                    mock.Mock(), "qwen2.5:3b-instruct", [(100, 3.0), (300, 4.0)], sents,
                    work=work, min_dur=15, max_dur=65,
                )
            self.assertTrue(made_api)
            self.assertEqual(m_llm.call_count, 2)
            self.assertEqual(res[100][0]["title"], "Boss Bug")
            self.assertEqual(res[300][0]["title"], "Rescued Drop")


if __name__ == "__main__":
    unittest.main()
