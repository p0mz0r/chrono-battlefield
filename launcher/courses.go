// The course files of the exe's own release, synced into courses\ beside it on every start (#270, ADR 0010).
package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// syncCourses brings tag's course files (the SHA256SUMS.txt lines ending in .rhino-course.json) into dir: one dir
// lacks is written there, one that differs from the operator's is put in offer for the page to ask about, unless
// the operator kept their own against that very version. Nothing in dir is ever overwritten; a download that fails
// or doesn't match its line is skipped, and the next start tries again. Offline it returns at once.
func syncCourses(base, tag, dir, offer string) {
	sums, err := download(&http.Client{Timeout: 3 * time.Second}, base+"/download/"+tag+"/SHA256SUMS.txt", 1<<16)
	if err != nil {
		return
	}
	// It holds up the window, so the courses share one deadline; what doesn't make it comes on the next start.
	// ponytail: one file at a time; download them side by side if releases grow to dozens of courses.
	deadline := time.Now().Add(syncBudget)
	// Offers are made afresh: one the operator has since settled by hand, or this release no longer makes, goes.
	old, _ := filepath.Glob(filepath.Join(offer, "*.rhino-course.json"))
	for _, path := range old {
		os.Remove(path)
	}
	kept, _ := os.ReadFile(filepath.Join(offer, keptFile))
	for _, line := range strings.Split(string(sums), "\n") {
		sum, name, ok := strings.Cut(strings.TrimSpace(line), "  ")
		if !ok || !courseName(name) {
			continue
		}
		// The operator's file stays; a release version that differs from it is offered on the page instead.
		into := dir
		if have, err := os.ReadFile(filepath.Join(dir, name)); err == nil {
			if hash(have) == sum || strings.Contains(string(kept), sum+"  "+name+"\n") {
				continue
			}
			into = offer
		}
		left := time.Until(deadline)
		if left <= 0 {
			return
		}
		data, err := download(&http.Client{Timeout: left}, base+"/download/"+tag+"/"+name, maxCourse)
		if err != nil || hash(data) != sum {
			continue
		}
		os.MkdirAll(into, 0o755)
		os.WriteFile(filepath.Join(into, name), data, 0o644)
	}
}

// How long a start waits for course downloads, all of them together. A variable, so a test can run it out.
var syncBudget = 20 * time.Second

// The largest course file the page is given (a custom map rides inside it).
const maxCourse = 8 << 20

// In offer: a sha256sum line per release version the operator kept their own file against.
// ponytail: only grows, a line per kept version; prune lines no release offers any more if it ever gets long.
const keptFile = "kept.txt"

func hash(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

// courseRoutes serves the course files in dir (GET /__courses, imported by the page on start, #161) and the release
// versions syncCourses offered from offer (GET /__courses/offered), and takes the operator's answer (POST
// /__courses/offered, {"replace": [names], "keep": [names]}). A replaced file stays beside it as .bak, which the
// page doesn't import.
func courseRoutes(mux *http.ServeMux, dir, offer string) {
	files := func(w http.ResponseWriter, folder string) {
		found := map[string]string{}
		names, _ := filepath.Glob(filepath.Join(folder, "*.rhino-course.json"))
		for _, name := range names {
			if stat, err := os.Stat(name); err == nil && stat.Size() < maxCourse {
				if text, err := os.ReadFile(name); err == nil {
					found[filepath.Base(name)] = string(text)
				}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(found)
	}
	mux.HandleFunc("GET /__courses", func(w http.ResponseWriter, r *http.Request) { files(w, dir) })
	mux.HandleFunc("GET /__courses/offered", func(w http.ResponseWriter, r *http.Request) { files(w, offer) })
	mux.HandleFunc("POST /__courses/offered", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Sec-Fetch-Site") != "same-origin" { // a page elsewhere can POST here too
			http.Error(w, "Not the game", http.StatusForbidden)
			return
		}
		var choice struct{ Replace, Keep []string }
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&choice); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		for _, name := range append(choice.Replace, choice.Keep...) {
			if !courseName(name) {
				http.Error(w, "Not a course file: "+name, http.StatusBadRequest)
				return
			}
		}
		for _, name := range choice.Replace {
			data, err := os.ReadFile(filepath.Join(offer, name))
			if err != nil {
				continue // answered already
			}
			path := filepath.Join(dir, name)
			if err := os.Rename(path, path+".bak"); err != nil && !errors.Is(err, fs.ErrNotExist) {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			if err := os.WriteFile(path, data, 0o644); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			os.Remove(filepath.Join(offer, name))
		}
		for _, name := range choice.Keep {
			data, err := os.ReadFile(filepath.Join(offer, name))
			if err != nil {
				continue
			}
			f, err := os.OpenFile(filepath.Join(offer, keptFile), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			_, err = f.WriteString(hash(data) + "  " + name + "\n")
			f.Close()
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			os.Remove(filepath.Join(offer, name))
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// courseName reports whether name is a course file's bare name: it comes from the network or the page, and must
// never reach outside the folder it is joined to.
func courseName(name string) bool {
	return strings.HasSuffix(name, ".rhino-course.json") && !strings.ContainsAny(name, `/\:`) && !strings.HasPrefix(name, ".")
}

// download GETs url, at most limit bytes; anything but 200 is an error.
func download(client *http.Client, url string, limit int64) ([]byte, error) {
	res, err := client.Get(url)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, errors.New(url + ": " + res.Status)
	}
	return io.ReadAll(io.LimitReader(res.Body, limit))
}
