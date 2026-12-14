import { useEffect, useState } from "../imports/Preact.js"
import { request_signal } from "./NetworkAccess.js"
import _ from "../imports/lodash-es.js"

/** @typedef {{ install: Number, precompile: Number, load: Number }} LoadingTime */

/**
 * @typedef PackageTimingData
 * @type {{
 *  times: Map<String,LoadingTime>,
 *  packages: Map<String,String[]>,
 * }}
 */

/** @type {{ current: Promise<PackageTimingData>? }} */
const data_promise_ref = { current: null }

export const get_data = () => {
    if (data_promise_ref.current != null) {
        return data_promise_ref.current
    } else {
        const times_p = fetch("./network/timings", { signal: request_signal() })
            .then((res) => (res.ok ? res.text() : ""))
            .then((text) => {
                const lines = text.split("\n")
                if (!text) return new Map()
                return new Map(
                    lines.slice(1).map((line) => {
                        let [pkg = "", ...times] = line.split(",")

                        return [pkg, { install: Number(times[0]), precompile: Number(times[1]), load: Number(times[2]) }]
                    })
                )
            })

        const packages_p = fetch("./network/packages", { signal: request_signal() })
            .then((res) => (res.ok ? res.text() : ""))
            .then(
                (text) =>
                    new Map(
                        text.split("\n").filter(Boolean).map((line) => {
                            let [pkg = "", ...deps] = line.split(",")
                            return [pkg, deps]
                        })
                    )
            )

        data_promise_ref.current = Promise.all([times_p, packages_p])
            .then(([times, packages]) => ({ times, packages }))
            .catch(() => ({ times: new Map(), packages: new Map() }))

        return data_promise_ref.current
    }
}

export const usePackageTimingData = () => {
    const [data, set_data] = useState(/** @type {PackageTimingData?} */ (null))

    useEffect(() => {
        get_data().then(set_data)
    }, [])

    return data
}

const recursive_deps = (/** @type {PackageTimingData} */ data, /** @type {string} */ pkg, found = []) => {
    const deps = data.packages.get(pkg)
    if (deps == null) {
        return []
    } else {
        const newfound = _.union(found, deps)
        return [...deps, ..._.difference(deps, found).flatMap((dep) => recursive_deps(data, dep, newfound))]
    }
}

export const time_estimate = (/** @type {PackageTimingData} */ data, /** @type {string[]} */ packages) => {
    let deps = packages.flatMap((pkg) => recursive_deps(data, pkg))
    let times = _.uniq([...packages, ...deps])
        .map((pkg) => data.times.get(pkg))
        .filter((x) => x != null)

    let sum = (xs) => xs.reduce((acc, x) => acc + (x == null || isNaN(x) ? 0 : x), 0)

    return {
        install: sum(times.map(_.property("install"))) * timing_weights.install,
        precompile: sum(times.map(_.property("precompile"))) * timing_weights.precompile,
        load: sum(times.map(_.property("load"))) * timing_weights.load,
    }
}

const timing_weights = {
    // Because the GitHub Action runner has superfast internet
    install: 2,
    // Because the GitHub Action runner has average compute speed
    load: 1,
    // Because precompilation happens in parallel
    precompile: 0.3,
}
