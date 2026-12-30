using Test
import Logging, UUIDs

@testset "PlutoCellLogger respects JULIA_DEBUG" begin
    notebook_id, cell_id = UUIDs.uuid4(), UUIDs.uuid4()
    logs = Channel{Any}(10)
    PlutoRunner.setup_plutologger(notebook_id, logs)
    try
        logger = PlutoRunner.get_cell_logger(notebook_id, cell_id)
        Logging.with_logger(logger) do
            withenv("JULIA_DEBUG" => nothing) do
                @debug "disabled" _module=Base _group=:loading
            end
            withenv("JULIA_DEBUG" => "Pluto,loading") do
                @debug "selected" _module=Base _group=:loading
                @debug "unselected" _module=Base _group=:other
            end
        end
    finally
        close(logs)
        delete!(PlutoRunner.pluto_cell_loggers, cell_id)
        delete!(PlutoRunner.pluto_log_channels, notebook_id)
    end
    @test [log["msg"][1] for log in logs] == ["selected"]
end
