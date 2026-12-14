# PlutoRunner is a stdlib-only package. Load it from its package directory
# without developing or instantiating an environment on the worker.
let original_load_path = copy(LOAD_PATH)
    try
        copy!(LOAD_PATH, [@__DIR__, "@stdlib"])
        @eval import PlutoRunner
    finally
        copy!(LOAD_PATH, original_load_path)
    end
end
