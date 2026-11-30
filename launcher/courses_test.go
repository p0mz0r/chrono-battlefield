package main

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A release v0.2.0 with these course files as assets, each with its line in SHA256SUMS.txt.
func courseRelease(t *testing.T, courses map[string]string) string {
	t.Helper()
	sums := fmt.Sprintf("%x  rhino-race.exe\n", sha256.Sum256([]byte("exe")))
	for name, text := range courses {
		sums += fmt.Sprintf("%x  %s\n", sha256.Sum256([]byte(text)), name)
	}
	// One handler, so a name like ../x is served as asked (the mux would refuse to route it).
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name, _ := strings.CutPrefix(r.URL.Path, "/releases/download/v0.2.0/")
		if name == "SHA256SUMS.txt" {
			w.Write([]byte(sums))
		} else if text, ok := courses[name]; ok {
			w.Write([]byte(text))
		} else {
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(gh.Close)
	return gh.URL + "/releases"
}

// courses\ beside the exe and the launcher's folder for offered courses, both empty.
func courseDirs(t *testing.T) (dir, offer string) {
	t.Helper()
	root := t.TempDir()
	return filepath.Join(root, "courses"), filepath.Join(root, "appdata", "release-courses")
}

func TestSyncAddsACourseTheFolderLacks(t *testing.T) {
	dir, offer := courseDirs(t)
	syncCourses(courseRelease(t, map[string]string{"isle.rhino-course.json": "isle"}), "v0.2.0", dir, offer)
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json")); got != "isle" {
		t.Errorf("courses\\isle = %q, want the release's", got)
	}
	if _, err := os.Stat(filepath.Join(offer, "isle.rhino-course.json")); err == nil {
		t.Error("a course that was missing is offered too, want it only written")
	}
}

// write puts text at path, making its folder.
func write(t *testing.T, path, text string) {
	t.Helper()
	os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSyncWritesNothingItCannotTrust(t *testing.T) {
	for _, c := range []struct {
		name string
		base func(t *testing.T) string
	}{
		{"checksum mismatch", func(t *testing.T) string {
			gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if filepath.Base(r.URL.Path) == "SHA256SUMS.txt" {
					fmt.Fprintf(w, "%x  isle.rhino-course.json\n", sha256.Sum256([]byte("isle")))
				} else {
					w.Write([]byte("tampered"))
				}
			}))
			t.Cleanup(gh.Close)
			return gh.URL + "/releases"
		}},
		{"a name outside the folder", func(t *testing.T) string {
			return courseRelease(t, map[string]string{"../isle.rhino-course.json": "isle", `..\isle.rhino-course.json`: "isle"})
		}},
		{"offline", func(t *testing.T) string { return "http://127.0.0.1:1/releases" }},
		{"no course lines", func(t *testing.T) string { return courseRelease(t, nil) }},
		{"out of time", func(t *testing.T) string {
			syncBudget = 0
			t.Cleanup(func() { syncBudget = 20 * time.Second })
			return courseRelease(t, map[string]string{"isle.rhino-course.json": "isle"})
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			dir, offer := courseDirs(t)
			syncCourses(c.base(t), "v0.2.0", dir, offer)
			for _, path := range []string{filepath.Join(dir, "isle.rhino-course.json"), filepath.Join(dir, "..", "isle.rhino-course.json"), offer} {
				if _, err := os.Stat(path); err == nil {
					t.Errorf("%s was written, want nothing", path)
				}
			}
		})
	}
}

// answer POSTs the operator's choice on the offered courses, as the page does (same origin unless site says otherwise).
func answer(t *testing.T, dir, offer, choice, site string) int {
	t.Helper()
	mux := http.NewServeMux()
	courseRoutes(mux, dir, offer)
	req := httptest.NewRequest("POST", "/__courses/offered", strings.NewReader(choice))
	req.Header.Set("Sec-Fetch-Site", site)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec.Code
}

func TestReplacingAnOfferedCourseKeepsTheOperatorsAsBak(t *testing.T) {
	dir, offer := courseDirs(t)
	write(t, filepath.Join(dir, "isle.rhino-course.json"), "my isle")
	syncCourses(courseRelease(t, map[string]string{"isle.rhino-course.json": "new isle"}), "v0.2.0", dir, offer)
	if code := answer(t, dir, offer, `{"replace":["isle.rhino-course.json"]}`, "same-origin"); code != http.StatusNoContent {
		t.Fatalf("POST = %d, want 204", code)
	}
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json")); got != "new isle" {
		t.Errorf("courses\\isle = %q, want the release's", got)
	}
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json.bak")); got != "my isle" {
		t.Errorf(".bak = %q, want the operator's", got)
	}
	if got := read(t, filepath.Join(offer, "isle.rhino-course.json")); got != "missing" {
		t.Errorf("still offered: %q", got)
	}
}

func TestAKeptCourseIsNotOfferedAgainUntilTheReleaseChangesIt(t *testing.T) {
	dir, offer := courseDirs(t)
	write(t, filepath.Join(dir, "isle.rhino-course.json"), "my isle")
	release := courseRelease(t, map[string]string{"isle.rhino-course.json": "new isle"})
	syncCourses(release, "v0.2.0", dir, offer)
	if code := answer(t, dir, offer, `{"keep":["isle.rhino-course.json"]}`, "same-origin"); code != http.StatusNoContent {
		t.Fatalf("POST = %d, want 204", code)
	}
	syncCourses(release, "v0.2.0", dir, offer)
	if got := read(t, filepath.Join(offer, "isle.rhino-course.json")); got != "missing" {
		t.Errorf("offered again after keep: %q", got)
	}
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json")); got != "my isle" {
		t.Errorf("courses\\isle = %q, want the operator's", got)
	}
	syncCourses(courseRelease(t, map[string]string{"isle.rhino-course.json": "newer isle"}), "v0.2.0", dir, offer)
	if got := read(t, filepath.Join(offer, "isle.rhino-course.json")); got != "newer isle" {
		t.Errorf("a later change offered = %q, want it offered", got)
	}
}

func TestOnlyTheGameAnswersAnOffer(t *testing.T) {
	dir, offer := courseDirs(t)
	write(t, filepath.Join(dir, "isle.rhino-course.json"), "my isle")
	syncCourses(courseRelease(t, map[string]string{"isle.rhino-course.json": "new isle"}), "v0.2.0", dir, offer)
	if code := answer(t, dir, offer, `{"replace":["isle.rhino-course.json"]}`, "cross-site"); code != http.StatusForbidden {
		t.Errorf("cross-site POST = %d, want 403", code)
	}
	if code := answer(t, dir, offer, `{"replace":["../isle.rhino-course.json"]}`, "same-origin"); code != http.StatusBadRequest {
		t.Errorf("a name outside the folder = %d, want 400", code)
	}
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json")); got != "my isle" {
		t.Errorf("courses\\isle = %q, want the operator's", got)
	}
}

func TestSyncOffersAChangedCourseWithoutOverwritingIt(t *testing.T) {
	dir, offer := courseDirs(t)
	write(t, filepath.Join(dir, "isle.rhino-course.json"), "my isle")
	write(t, filepath.Join(dir, "bay.rhino-course.json"), "bay")
	syncCourses(courseRelease(t, map[string]string{"isle.rhino-course.json": "new isle", "bay.rhino-course.json": "bay"}), "v0.2.0", dir, offer)
	if got := read(t, filepath.Join(dir, "isle.rhino-course.json")); got != "my isle" {
		t.Errorf("courses\\isle = %q, want the operator's untouched", got)
	}
	if got := read(t, filepath.Join(offer, "isle.rhino-course.json")); got != "new isle" {
		t.Errorf("offered isle = %q, want the release's", got)
	}
	if got := read(t, filepath.Join(offer, "bay.rhino-course.json")); got != "missing" {
		t.Errorf("offered bay = %q, want none: it matches the release", got)
	}
	if got := read(t, filepath.Join(dir, "bay.rhino-course.json")); got != "bay" {
		t.Errorf("courses\\bay = %q, want it untouched", got)
	}
}
